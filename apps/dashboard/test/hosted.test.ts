import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ROOT, Store } from "@pan/core";
import { hostedReturnAddress } from "@pan/publish";
import { safeSeedDir } from "../src/dev/seed.ts";
import { createApp } from "../src/server/app.ts";
import { Auth, Throttle, addressKey, setPassword } from "../src/server/auth.ts";
import { Data } from "../src/server/data.ts";
import { Deps } from "../src/server/deps.ts";
import { startDashboard } from "../src/server/index.ts";
import { hostedFrom } from "../src/server/security.ts";

const dir = mkdtempSync(join(tmpdir(), "pan-hosted-")), HOST = "pan.example.com", ORIGIN = `https://${HOST}`, PASS = "correct horse battery";
const old = { data: process.env.PAN_DATA_DIR, url: process.env.PAN_PUBLIC_URL, bind: process.env.PAN_BIND };
const login = join(dir, "login.json"), saved = () => JSON.parse(readFileSync(login, "utf8")) as { password: { hash: string }; sessions: { hash: string; expiresAt: string }[] };
let store: Store, port = 0, url = "", close: () => Promise<void>, visitor = 0;
const begun: string[] = [];
const publish: any = {
  ensureAccounts: () => [], routesFor: () => [], bufferSlotsLeft: () => 3, connectionStatus: () => [], savedApps: () => ({ google: true, meta: false, buffer: false }), mayBeLive: () => false,
  beginConnection: (_s: Store, _c: string, _p: string, o: any) => { begun.push(o.redirectUri); return { url: "https://accounts.google.com/x", state: "s" }; },
  completeConnection: async () => ({ platform: "youtube", handle: "@x" }),
};
const start = async () => { ({ url, port, close } = await startDashboard({ store, port: 0, publish, brain: {} as any, studio: {} as any, animation: { listStyles: () => [] } as any })); };

interface Answer { status: number; headers: IncomingHttpHeaders; text: string }
/** Speaks to the server the way the proxy does: public Host, and the visitor's address last. */
const ask = (method: string, path: string, o: { body?: unknown; cookie?: string; from?: string; headers?: Record<string, string> } = {}) => new Promise<Answer>((resolve, reject) => {
  const change = method !== "GET" && method !== "HEAD", data = change ? JSON.stringify(o.body ?? {}) : undefined;
  const r = request({ host: "127.0.0.1", port, method, path, headers: {
    Host: HOST, "X-Forwarded-For": o.from ?? "203.0.113.1", ...(change && { Origin: ORIGIN, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data!) }), ...(o.cookie && { Cookie: o.cookie }), ...o.headers } }, (res) => {
    let text = ""; res.setEncoding("utf8"); res.on("data", (d) => text += d); res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, text }));
  }).on("error", reject);
  r.end(data);
});
/** Each call comes from a new address unless one is given, so that tests do not slow each other down. */
const tryLogin = (password: string, from = `198.51.100.${++visitor}`) => ask("POST", "/api/login", { body: { password }, from });
const enter = async (from?: string) => { const r = await tryLogin(PASS, from); assert.equal(r.status, 200, r.text); return r.headers["set-cookie"]![0]!.split(";")[0]!; };
const inside = async (cookie: string) => (await ask("GET", "/api/state", { cookie })).status;

before(async () => {
  Object.assign(process.env, { PAN_DATA_DIR: dir, PAN_PUBLIC_URL: ORIGIN }); delete process.env.PAN_BIND;
  store = new Store(join(dir, "t.db"));
  await assert.rejects(start(), /npm run password/, "no password, no start");
  writeFileSync(login, "{\"password\":"); await assert.rejects(start(), /npm run password/, "a damaged file is no password");
  await setPassword(PASS); await start();
});
after(async () => {
  await close(); store.close(); rmSync(dir, { recursive: true });
  for (const [k, v] of Object.entries({ PAN_DATA_DIR: old.data, PAN_PUBLIC_URL: old.url, PAN_BIND: old.bind })) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

test("the public address must be a plain https origin", () => {
  for (const v of ["http://pan.example.com", "https://pan.example.com/x", "https://a:b@pan.example.com", "https://pan.example.com/?a", "https://pan.example.com/#", "pan.example.com", "nonsense"]) assert.throws(() => hostedFrom({ PAN_PUBLIC_URL: v }), /https address/, v);
  assert.equal(hostedFrom({}), null); assert.equal(hostedFrom({ PAN_PUBLIC_URL: " " }), null);
  assert.deepEqual(hostedFrom({ PAN_PUBLIC_URL: "https://Pan.Example.com/", PAN_BIND: "0.0.0.0" }), { origin: ORIGIN, host: HOST, bind: "0.0.0.0" });
  assert.throws(() => hostedFrom({ PAN_PUBLIC_URL: ORIGIN, PAN_BIND: "example.com" }), /PAN_BIND/);
  assert.equal(url, ORIGIN);
});

test("every registered route needs the login, apart from the named exceptions", async () => {
  const auth = new Auth(store), app = createApp(new Data(store, new Deps({}), false, { hosted: true, returnTo: null }), () => port, { hosted: hostedFrom(), auth });
  auth.close();
  const routes = [...new Map(app.routes.map((r) => [`${r.method} ${r.path}`, r])).values()].filter((r) => r.path !== "/*" && r.path !== "*" || r.method !== "ALL");
  assert.ok(routes.length > 30, `only ${routes.length} routes found`);
  const open = new Set(["GET /healthz", "GET /login", "POST /api/login"]), seen = new Set<string>();
  for (const r of routes) {
    for (const method of r.method === "ALL" ? ["GET", "POST", "DELETE"] : r.method === "GET" ? ["GET", "HEAD"] : [r.method]) {
      const key = `${r.method} ${r.path}`; if (open.has(key)) { seen.add(key); continue; }
      const path = r.path.replace(/:\w+(\{[^}]*\})?/g, "x").replace(/\*/g, "x");
      for (const cookie of [undefined, "__Host-pan=", `__Host-pan=${"A".repeat(43)}`]) {
        const a = await ask(method, path, { cookie, headers: { Range: "bytes=0-1" } }), name = `${method} ${path}`;
        if (method === "GET" || method === "HEAD") assert.ok(a.status === 401 || (a.status === 303 && a.headers.location!.startsWith("/login")), `${name}: ${a.status}`); else assert.equal(a.status, 401, name);
        if (path.startsWith("/api/")) assert.equal(a.status, 401, name);
      }
    }
  }
  assert.deepEqual(seen, open);
  for (const p of ["/API/state", "//api/state", "/api//state", "/assets/../index.html", "/assets/%2e%2e/index.html", "/index.html", "/login/", "/login/../api/state", "/healthz/", "/.vite/manifest.json"]) assert.ok([400, 401, 303].includes((await ask("GET", p)).status), p);
  assert.equal((await ask("OPTIONS", "/api/state")).status, 401);
});

test("strangers can load the login page with its files, and nothing else of the app", { skip: !existsSync(join(ROOT, "apps/dashboard/dist/login.html")) && "not built" }, async () => {
  const page = await ask("GET", "/login"), files = [...page.text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
  assert.equal(page.status, 200); assert.ok(files.length >= 2);
  const fonts: string[] = [];
  for (const f of files) { const a = await ask("GET", f); assert.equal(a.status, 200, f); if (f.endsWith(".css")) fonts.push(...[...a.text.matchAll(/\/assets\/[\w.-]+\.woff2/g)].map((m) => m[0])); }
  assert.ok(fonts.length); for (const f of fonts) assert.equal((await ask("GET", f)).status, 200, f);
  const app = /src="(\/assets\/index-[^"]+)"/.exec(readFileSync(join(ROOT, "apps/dashboard/dist/index.html"), "utf8"))![1]!;
  assert.equal((await ask("GET", app)).status, 401);
  assert.equal((await ask("GET", app, { cookie: await enter() })).status, 200);
});

test("only the public host and origin", async () => {
  const cookie = await enter();
  for (const Host of ["evil.example", `127.0.0.1:${port}`, `localhost:${port}`, `${HOST}:444`]) assert.equal((await ask("GET", "/api/state", { cookie, headers: { Host } })).status, 403, Host);
  for (const Origin of ["https://evil.example", `http://${HOST}`, "null", `http://127.0.0.1:${port}`]) assert.equal((await ask("POST", "/api/pause", { cookie, body: { paused: true }, headers: { Origin } })).status, 403, Origin);
  const ok = await ask("POST", "/api/pause", { cookie, body: { paused: true } });
  assert.equal(ok.status, 200); assert.match(ok.headers["strict-transport-security"]!, /max-age=\d{8}/);
  const h = await ask("GET", "/healthz", { headers: { Host: "127.0.0.1:4400" } });
  assert.deepEqual([h.status, h.text], [200, "ok"]);
});

test("the cookie, and what is kept on disk", async () => {
  const r = await tryLogin(PASS), c = r.headers["set-cookie"]![0]!;
  assert.match(c, /^__Host-pan=[\w-]{43};/);
  for (const part of ["Path=/", "Secure", "HttpOnly", "SameSite=Lax", "Max-Age=2592000"]) assert.ok(c.split("; ").includes(part), part);
  assert.doesNotMatch(c, /Domain/i);
  const text = readFileSync(login, "utf8");
  assert.ok(!text.includes(c.split(/[=;]/)[1]!)); assert.ok(!text.includes(PASS));
  assert.equal(statSync(login).mode & 0o777, 0o600);
  assert.equal((await ask("GET", "/login", { cookie: c.split(";")[0] })).headers.location, "/");
});

test("sessions survive a restart, and end by log out, everywhere, time or a new password", async () => {
  const a = await enter(), b = await enter();
  await close(); await start();
  assert.deepEqual([await inside(a), await inside(b)], [200, 200]);
  const out = await ask("POST", "/api/logout", { cookie: a });
  assert.match(out.headers["set-cookie"]![0]!, /^__Host-pan=;.*Max-Age=0/);
  assert.deepEqual([await inside(a), await inside(b)], [401, 200]);
  const c = await enter(); await ask("POST", "/api/logout", { cookie: c, body: { everywhere: true } });
  assert.deepEqual([await inside(b), await inside(c)], [401, 401]);
  const d = await enter(), l = saved(); l.sessions.at(-1)!.expiresAt = new Date(Date.now() - 1000).toISOString(); writeFileSync(login, JSON.stringify(l));
  assert.equal(await inside(d), 401);
  // As `docker compose run app npm run password` does it: another process, while this one runs.
  const e = await enter(), cli = (input: string) => spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "apps/dashboard/src/server/password.ts")], { input, cwd: ROOT, env: { ...process.env, PAN_DATA_DIR: dir }, encoding: "utf8" });
  const short = cli("short\n"); assert.equal(short.status, 1); assert.match(short.stderr, /12 characters/); assert.equal(await inside(e), 200);
  const done = cli("another long password\n"); assert.equal(done.status, 0, done.stderr); assert.ok(!done.stdout.includes("another long"));
  assert.equal(await inside(e), 401); assert.equal((await tryLogin(PASS)).status, 401); assert.equal((await tryLogin("another long password")).status, 200);
  await setPassword(PASS); assert.equal(await inside(await enter()), 200);
  rmSync(login); assert.equal(await inside(e), 401, "no file, nobody gets in"); await setPassword(PASS);
});

test("wrong passwords: one answer, slower and slower, and never a locked out owner", async () => {
  await close(); await start(); store.sql.exec("DELETE FROM events");
  const owner = await enter("192.0.2.9"), bad = "192.0.2.66", answers: Answer[] = [];
  for (let i = 0; i < 5; i++) answers.push(await ask("POST", "/api/login", { body: { password: `wrong number ${i}` }, from: `10.0.0.${i}, ${bad}` }));
  assert.deepEqual([...new Set(answers.map((a) => `${a.status} ${a.text}`))], [`401 {"error":"That password is not right"}`]);
  const held = await ask("POST", "/api/login", { body: { password: PASS }, from: `1.2.3.4, ${bad}` });
  assert.equal(held.status, 429, "a made-up first entry does not help"); assert.ok(Number(held.headers["retry-after"]) >= 1);
  assert.equal(await inside(owner), 200); await enter("192.0.2.9");
  const log = store.sql.prepare("SELECT message FROM events WHERE message LIKE '%login%'").all() as { message: string }[];
  assert.equal(log.length, 1, "one line for a burst"); assert.ok(log[0]!.message.includes(bad)); assert.ok(!JSON.stringify(log).includes("wrong number"));
  assert.equal((await ask("POST", "/api/login", { body: {} })).status, 400);
});

test("many guesses at once do not pile up", async () => {
  const s = (await Promise.all(Array.from({ length: 12 }, (_, i) => ask("POST", "/api/login", { body: { password: "wrong wrong wrong" }, from: `192.0.2.${100 + i}` })))).map((a) => a.status);
  assert.deepEqual([...new Set(s)].sort(), [401, 429]); assert.ok(s.filter((x) => x === 401).length <= 6, s.join());
});

test("the slow-down itself", () => {
  const t = new Throttle(); let now = 1e12;
  const waits = []; for (let i = 0; i < 20; i++) { const w = t.attempt("a", now); if (w) { waits.push(w); now += w; } }
  assert.deepEqual(waits.slice(0, 4), [1000, 2000, 4000, 8000]);
  const crowd = new Throttle(); crowd.trust("home");
  for (let i = 0; i < 30; i++) assert.equal(crowd.attempt(`n${i}`, now), 0);
  assert.equal(crowd.attempt("n30", now), 0); assert.ok(crowd.attempt("n31", now) > 0, "strangers together get one try in 10 seconds");
  assert.equal(crowd.attempt("home", now), 0, "a known address is not held up by strangers"); assert.equal(crowd.attempt("n31", now + 10_001), 0);
  assert.equal(addressKey("::ffff:192.0.2.1"), "192.0.2.1"); assert.equal(addressKey("2001:db8:0:1:2:3:4:5"), addressKey("2001:db8:0:1::9")); assert.notEqual(addressKey("2001:db8:0:1::1"), addressKey("2001:db8:0:2::1"));
});

test("coming back from Google or Meta", async () => {
  const cookie = await enter(), site = { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
  for (const platform of ["youtube", "instagram"]) assert.equal((await ask("POST", "/api/connect/begin", { cookie, body: { channelId: "midnight-roulette", platform, handle: "x" } })).status, 200);
  assert.deepEqual(begun, Array(2).fill(`${ORIGIN}/connect/return`)); assert.equal(begun[0], hostedReturnAddress());
  const back = await ask("GET", "/connect/return?state=good&code=1", { cookie, headers: site });
  assert.deepEqual([back.status, back.headers.location], [303, `${ORIGIN}/#/accounts/return`]);
  assert.equal((await ask("GET", "/", { cookie, headers: site })).status === 403, false);
  for (const p of ["/api/state", "/media/video/x", "/anything"]) assert.equal((await ask("GET", p, { cookie, headers: site })).status, 403, p);
  assert.equal((await ask("GET", "/connect/return?state=good", { cookie, headers: { ...site, "Sec-Fetch-Dest": "iframe" } })).status, 403);
  assert.equal((await ask("GET", "/connect/return?state=good&code=1", { headers: site })).headers.location, `/login?next=${encodeURIComponent("/connect/return?state=good&code=1")}`);
  for (const p of ["/?next=https://evil.example", "//evil.example", "/x?next=//evil.example"]) assert.equal((await ask("GET", p)).headers.location, "/login", p);
});

test("no invented data on a hosted copy or next to real data", () => {
  const fresh = mkdtempSync(join(tmpdir(), "pan-seed-"));
  try {
    assert.throws(() => safeSeedDir(fresh), /hosted/);
    delete process.env.PAN_PUBLIC_URL;
    assert.ok(safeSeedDir(fresh));
    for (const f of ["login.json", "videos"]) { mkdirSync(join(fresh, f)); assert.throws(() => safeSeedDir(fresh), /already holds/); rmSync(join(fresh, f), { recursive: true }); }
  } finally { process.env.PAN_PUBLIC_URL = ORIGIN; rmSync(fresh, { recursive: true }); }
});

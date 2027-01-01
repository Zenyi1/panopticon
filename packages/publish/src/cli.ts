/** npx tsx packages/publish/src/cli.ts status | connect <channel> <platform> [--token] */
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { getChannel, loadChannels, Platform, Store } from "@pan/core";
import * as p from "./index.ts";
import { say } from "./secrets.ts";

/** Secrets are typed or pasted here, not given as arguments, so they stay out of the shell history. */
async function ask(question: string, hidden = false): Promise<string> {
  let mute = false;
  const out = new Writable({ write(chunk, _enc, done) { if (!mute) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output: out, terminal: process.stdin.isTTY });
  const answer = rl.question(question);
  mute = hidden;
  try { return (await answer).trim(); } finally { rl.close(); if (hidden) process.stdout.write("\n"); }
}

/** Waits for the browser to come back from the platform's sign-in page. */
async function signIn(store: Store, channelId: string, platform: Platform, handle?: string) {
  const google = platform === "youtube", host = google ? "127.0.0.1" : "localhost";
  const server = createServer();
  await new Promise<void>((ok, bad) => { server.once("error", bad); server.listen(google ? 0 : 8766, host, ok); });
  const redirectUri = `http://${host}:${(server.address() as { port: number }).port}/callback`;
  try {
    const { url, state } = p.beginConnection(store, channelId, platform, { redirectUri, handle });
    console.log(`\nOpen this address in the browser where you are signed in:\n\n${url}\n\nWaiting (ten minutes at most)...`);
    const back = await new Promise<URLSearchParams>((ok, bad) => {
      const t = setTimeout(() => bad(new Error("Nobody signed in. Start again.")), 10 * 60_000);
      server.on("request", (req, res) => {
        const u = new URL(req.url ?? "/", redirectUri), ours = u.pathname === "/callback" && u.searchParams.get("state") === state;
        res.writeHead(ours ? 200 : 404, { "Content-Type": "text/plain; charset=utf-8", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" });
        res.end(ours ? "Done. You can close this tab and go back to the terminal." : "Not found");
        if (ours) { clearTimeout(t); ok(u.searchParams); }
      });
    });
    return await p.completeConnection(store, { state: back.get("state"), code: back.get("code"), error: back.get("error") });
  } finally { server.close(); server.closeAllConnections(); }
}

async function connect(store: Store, channelId: string, platform: Platform, pasteToken: boolean) {
  const a = p.ensureAccounts(store, getChannel(channelId)).find((x) => x.platform === platform);
  if (!a) throw new Error(`${channelId} does not post to ${platform}`);
  // The platforms send the browser back to this machine's loopback address, which only works when the browser runs here too.
  if (p.hostedReturnAddress() && (a.route === "youtube_api" || (a.route === "instagram_api" && !pasteToken)))
    throw new Error(`This copy runs on a server, so sign in from the dashboard instead: ${new URL("/", p.hostedReturnAddress()!)} (Accounts)`);
  const apps = p.savedApps();
  if (a.route === "youtube_api") {
    if (!apps.google) p.saveGoogleApp({ clientId: await ask("Google client ID: "), clientSecret: await ask("Google client secret (not shown): ", true) });
    return signIn(store, channelId, platform);
  }
  if (a.route === "instagram_api") {
    if (!apps.meta) p.saveMetaApp({ appId: await ask("Meta app ID: "), appSecret: await ask("Meta app secret (not shown): ", true), configId: await ask("Login configuration ID (Enter if you have none): ") });
    const handle = await ask("Instagram username of this channel: ");
    return pasteToken ? p.connectInstagramToken(store, channelId, { token: await ask("Token (not shown): ", true), handle }) : signIn(store, channelId, platform, handle);
  }
  if (a.route === "buffer") {
    const all = apps.buffer && !pasteToken ? await p.listBufferChannels() : await p.saveBufferKey(await ask("Buffer API key (not shown): ", true));
    const fit = all.filter((c) => c.service === platform);
    if (!fit.length) throw new Error(`Buffer has no ${platform} account yet. Connect it inside Buffer first.`);
    fit.forEach((c, i) => console.log(`${i + 1}. ${c.name}`));
    const pick = fit[Number(await ask("Number of the account for this channel: ")) - 1];
    if (!pick) throw new Error("No such number");
    return p.connectBufferChannel(store, channelId, platform, pick.id);
  }
  throw new Error(`${platform} on ${channelId} is posted by hand; there is nothing to connect`);
}

const [cmd, channelId, platformArg] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
let store: Store | undefined;
try {
  if (cmd === "status") {
    store = new Store();
    for (const c of loadChannels()) p.ensureAccounts(store, c);
    console.table(p.connectionStatus(store).map(({ endsAt, error, ...x }) => ({ ...x, endsAt: endsAt?.slice(0, 10) ?? "", error: error ?? "" })));
  } else if (cmd === "connect" && channelId && Platform.safeParse(platformArg).success) {
    store = new Store();
    const a = await connect(store, channelId, Platform.parse(platformArg), process.argv.includes("--token"));
    console.log(`Connected ${a.platform}: ${a.handle ?? "(no name)"}`);
  } else {
    console.log("Usage:\n  npx tsx packages/publish/src/cli.ts status\n  npx tsx packages/publish/src/cli.ts connect <channel> <youtube|instagram|tiktok> [--token]\n\n--token: paste a new Buffer key, or an Instagram token made in Meta's settings.\nOn a server, sign in to YouTube and Instagram from the dashboard.");
    process.exitCode = cmd ? 1 : 0;
  }
} catch (e) { console.error(say(e)); process.exitCode = 1; }
finally { store?.close(); }

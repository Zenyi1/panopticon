import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { videoDir, type ChannelConfig, type Narration, type Script, type Store, type Video, type VideoStatus } from "@pan/core";
import { mediaChecks, verdict, durationCheck, type Check } from "./checks.ts";
import { MAX_ROUNDS, settle, type Correcting } from "./correct.ts";
import { withDefaults, type StudioDeps } from "./deps.ts";
import type { Hook } from "./hooks.ts";
import { isExplainer } from "./explainer.ts";
import { takeLease } from "./lease.ts";
import { activityProblems, paceCheck } from "./pacing.ts";
import { hashOf, lengthRange, narrationOf, readingSpeed, recordPace, spokenWords, wpmRange } from "./text.ts";
import { clearer, type Viewing } from "./viewer.ts";
import { isLayout, lengthProblem, problemsWith, QualityError, repair, rewrite, tidy, writeContext, writeScript, type Draft } from "./write.ts";

const WORKING: VideoStatus[] = ["scripting", "voicing", "rendering", "checking"];
/** Tries at the same stage, counting crashes, before giving up. */
export const MAX_ATTEMPTS = 4;
/** Full rewrites to make an ending land, before giving up on the idea. */
export const MAX_ENDINGS = 2;
/** Claude or the voice being unavailable is not the video's fault, so waiting for them is allowed for about two days. */
const MAX_OUTAGES = 50;
const MINUTE = 60_000;
const isOutage = (m: string) => /claude (exited|error|timed out)|ENOENT|not set up on this computer|could not start|ENOSPC|EAI_AGAIN/i.test(m);

/** Progress that must survive a crash, next to the video's files. */
interface Work extends Correcting { draft?: Draft; /** notes for the one automatic rewrite */ redo?: string[]; redone?: boolean; /** the redo is about the ending, so the whole story may change */ rebuild?: boolean; endings?: number; /** the explanation that viewers followed best so far */ best?: { script: Script; viewing: Viewing }; /** the opening that won, kept through rewrites */ hook?: Hook; /** reading speed this video started with */ base?: number; speed?: number; fits?: number; voiced?: { key: string; narration: Narration }; rendered?: { key: string; filePath: string; thumbnailPath: string; durationSec: number } }

class Stopped extends Error {}

/** Gives a failed video a fresh start from its current text, or from its idea if it has none. */
export function retryVideo(store: Store, videoId: string): boolean {
  const v = store.get("videos", { id: videoId });
  if (!v || !store.update("videos", { id: videoId, status: "failed" }, { status: v.script ? "voicing" : "scripting", error: null, quality: null, attempts: 0, updatedAt: new Date().toISOString() })) return false;
  rmSync(join(videoDir(videoId), "work.json"), { force: true });
  store.log("studio", `Trying "${v.title}" again`, { channelId: v.channelId, data: { videoId } });
  return true;
}

/** Takes a video as far as it can go: to `review` or `ready`, or to `failed` with the reason. Safe to call again after a crash. */
export async function produceVideo(store: Store, channel: ChannelConfig, videoId: string, deps?: Partial<StudioDeps>): Promise<Video> {
  const d = withDefaults(deps), current = () => store.get("videos", { id: videoId })!;
  const first = store.get("videos", { id: videoId });
  if (!first || first.channelId !== channel.id) throw new Error(`unknown video ${videoId}`);
  if (!WORKING.includes(first.status)) return first;
  const lease = takeLease(store, videoId, d.now().getTime());
  if (!lease) return first;

  const say = (message: string, level: "info" | "warn" | "error" = "info") => store.log("studio", message, { channelId: channel.id, level, data: { videoId } });
  const dir = videoDir(videoId), file = join(dir, "work.json");
  let work: Work = {};
  try { if (existsSync(file)) work = JSON.parse(readFileSync(file, "utf8")) as Work; } catch { /* a damaged file only costs repeated work */ }
  const save = (patch: Partial<Work>) => { work = { ...work, ...patch }; writeFileSync(`${file}.tmp`, JSON.stringify(work)); renameSync(`${file}.tmp`, file); };
  /** Moves on only if nobody else changed the video meanwhile, for example the owner rejecting it. */
  const move = (from: VideoStatus, patch: Partial<Video>) => {
    if (!lease.stillMine() || !store.update("videos", { id: videoId, status: from }, { ...patch, updatedAt: d.now().toISOString() })) throw new Stopped();
  };
  const fail = (reason: string) => {
    const v = current();
    if (WORKING.includes(v.status) && store.update("videos", { id: videoId, status: v.status }, { status: "failed", error: reason.slice(0, 1500), updatedAt: d.now().toISOString() })) say(`Gave up on "${v.title}": ${reason}`.slice(0, 600), "error");
  };
  /** The one automatic second chance. After that the video fails. */
  const secondChance = (from: VideoStatus, reasons: string[], fix: "script" | "render", quality?: Check[]) => {
    const report = quality ? { quality: { passed: false, checks: quality } } : {};
    // notes still waiting outside the writing stage mean the app closed before the rewrite could start
    const pending = work.redo !== undefined && from !== "scripting";
    if (work.redone && !pending) { move(from, report); fail(`Did not pass after one rewrite. ${reasons.join(" ")}`); return; }
    say(`"${current().title}" ${fix === "script" ? "needs a rewrite" : "will be rendered again"}: ${reasons.join(" ")}`.slice(0, 600), "warn");
    if (fix === "render") { save({ redone: true, voiced: undefined, rendered: undefined }); move(from, { ...report, status: "voicing", attempts: 0 }); }
    else { save({ redone: true, redo: reasons, rebuild: false, best: undefined, draft: undefined, fits: 0, speed: undefined }); move(from, { ...report, status: "scripting", attempts: 0 }); }
  };
  /** Judges the text and repairs flagged lines in place. Null when that ended this stage. */
  const settled = async (from: VideoStatus, script: Script) => {
    const r = await settle(store, channel, current(), script, d, { get: () => work, save, keep: (x) => move(from, { script: x, title: x.title }), say: (m) => say(m.slice(0, 600)) });
    const reasons = verdict(r.checks).reasons;
    if (r.outcome === "structural") secondChance(from, reasons, "script", r.checks);
    if (r.outcome === "ending") {
      const quality = { passed: false, checks: r.checks }, used = work.endings ?? 0;
      // a rewrite already asked for but not begun, because the app closed in between, is not counted again
      const pending = work.rebuild && work.redo !== undefined;
      const now = { script: r.script, viewing: work.watched! }, best = isExplainer(channel) ? clearer(work.best, now) : now;
      if (used >= MAX_ENDINGS && !pending && !work.lenient && !best.viewing.blocked) {
        say(`"${best.script.title}" is kept as the clearest of ${used + 1} versions, with a remark: ${verdict(best.viewing.checks).reasons.join(" ")}`);
        // the text is stored first: a crash in between only repeats this choice
        save({ best, watched: best.viewing });
        move(from, { script: best.script, title: best.script.title, status: "voicing", attempts: 0 });
        save({ lenient: true, rounds: 0, final: undefined, fits: 0, speed: undefined, base: undefined });
        return null;
      }
      if (used >= MAX_ENDINGS && !pending) { move(from, { quality }); fail(`Viewers still do not get it after ${MAX_ENDINGS} rewrites. ${reasons.join(" ")}`); return null; }
      say(`"${script.title}" needs a rewrite: ${reasons.join(" ")}`.slice(0, 600), "warn");
      save({ endings: pending ? used : used + 1, redo: best.viewing.notes, best, rebuild: true, draft: undefined, fits: 0, speed: undefined });
      // the next version starts from the clearest one, not from a rewrite that made things worse
      move(from, { quality, script: best.script, title: best.script.title, status: "scripting", attempts: 0 });
    }
    if (r.outcome === "refused") { move(from, { quality: { passed: false, checks: r.checks } }); fail(`Could not be corrected in ${MAX_ROUNDS} rounds. ${reasons.join(" ")}`); }
    return r.outcome === "ok" ? r : null;
  };
  /** Length changes touch text that was already approved, so they earn at least one more round of corrections. */
  const reopen = () => save({ rounds: Math.min(work.rounds ?? 0, MAX_ROUNDS - 1), final: undefined });

  const stages: Record<string, () => Promise<void>> = {
    async scripting() {
      const v = current();
      let script: Script, traits = v.traits;
      if (work.redo && v.script) {
        script = await (work.rebuild ? rewrite : repair)(store, channel, { ...await writeContext(store, channel, v, d), hook: work.hook }, v.script, work.redo, d);
        // the notes are kept until the new text is stored, so a crash here repeats the rewrite instead of skipping it
      } else {
        script = await writeScript(store, channel, v, d, work.draft, (draft) => save({ draft }));
        const h = work.draft?.hook;
        if (h) {
          traits = { ...traits, hookType: h.winner.type };
          save({ hook: h.winner });
          store.log("studio", `Opening for "${script.title}": "${h.winner.line}" (${h.winner.type}) won against ${h.hooks.filter((o) => o !== h.winner).map((o) => `"${o.line}" (${o.type})`).join(", ")}. ${h.why}`.slice(0, 900), { channelId: channel.id, data: { videoId, hooks: h.hooks, winner: h.winner } });
        }
      }
      move("scripting", { script, traits, title: script.title, status: "voicing", attempts: 1 });
      save({ redo: undefined, rebuild: undefined, base: undefined, draft: undefined, rounds: 0, final: undefined });
      say(`Wrote "${script.title}"`);
    },

    async voicing() {
      let script = current().script!;
      const { min, max } = lengthRange(channel), WPM = wpmRange(channel);
      if (!work.base) save({ base: readingSpeed(store, channel) });
      for (;;) {
        // Settle the words first: narrating a line that is about to change is wasted work.
        const ok = await settled("voicing", script);
        if (!ok) return;
        script = ok.script;
        const base = work.base!, speed = work.speed ?? base, key = hashOf([script.beats.map((b) => [b.id, b.narration, b.holdSeconds, b.delivery]), channel.voice.id, speed, channel.language]);
        if (work.voiced?.key !== key || !existsSync(work.voiced.narration.wavPath)) {
          const narration = await d.narrate({ beats: script.beats, voice: { id: channel.voice.id, speed }, language: channel.language, outDir: dir });
          save({ voiced: { key, narration } });
          if (speed === base) recordPace(store, channel, script, narration.durationSec, speed);
        }
        const sec = work.voiced!.narration.durationSec;
        // The reading must fit the length and the range of pace at once; the word count decides where those meet.
        const spoken = spokenWords(narrationOf(script), channel.language), low = Math.max(min, (spoken / WPM.max) * 60), high = Math.min(max, (spoken / WPM.min) * 60);
        const fits = work.fits ?? 0;
        if (sec >= low && sec <= high) {
          const still = await activityProblems(channel, script, work.voiced!.narration, d, "measured");
          if (!still.length) break;
          if (fits >= 3) return secondChance("voicing", still, "script", [await paceCheck(channel, script, work.voiced!.narration, d)]);
          say(`"${script.title}" is too slow to look at; adding cuts`);
          script = await repair(store, channel, await writeContext(store, channel, current(), d), script, still, d, { known: (await problemsWith(store, channel, script, d, false)).filter(isLayout) });
          save({ fits: fits + 1 }); reopen();
          move("voicing", { script, title: script.title });
          continue;
        }
        if (fits >= 3) return secondChance("voicing", [lengthProblem(store, channel, script, sec)], "script", [durationCheck(channel, sec), await paceCheck(channel, script, work.voiced!.narration, d)]);
        // A near miss is solved by reading slightly faster or slower; anything more would be audible, so the text changes.
        const room = Math.min(2, (high - low) / 2), nudged = speed * (sec / (sec < low ? low + room : high - room));
        if (high >= low && Math.abs(nudged / readingSpeed(store, channel) - 1) <= 0.07) { save({ fits: fits + 1, speed: Number(nudged.toFixed(3)) }); continue; }
        say(`"${script.title}" came out at ${sec.toFixed(0)} s; adjusting the text`);
        script = tidy(await repair(store, channel, await writeContext(store, channel, current(), d), script, [lengthProblem(store, channel, script, sec)], d, { known: (await problemsWith(store, channel, script, d, false)).filter(isLayout) }), channel);
        save({ fits: fits + 1, speed: undefined, base: readingSpeed(store, channel) }); reopen();
        move("voicing", { script, title: script.title });
      }
      move("voicing", { status: "rendering", attempts: 1, durationSec: work.voiced!.narration.durationSec });
      say(`Narrated "${script.title}" (${work.voiced!.narration.durationSec.toFixed(0)} s)`);
    },

    async rendering() {
      const v = current();
      if (!work.voiced || !existsSync(work.voiced.narration.wavPath)) return move("rendering", { status: "voicing" });
      const { narration } = work.voiced, key = hashOf([v.script, narration, channel.style, channel.theme]);
      if (work.rendered?.key !== key || !existsSync(work.rendered.filePath)) {
        let shown = 0;
        const r = await d.renderVideo({ script: v.script!, narration, styleId: channel.style, theme: channel.theme, seed: videoId, outDir: dir, onProgress: (f) => {
          if (f - shown >= 0.1) { shown = f; store.setSetting(`studio:progress:${videoId}`, f.toFixed(2)); }
        } });
        save({ rendered: { key, ...r } });
      }
      const { filePath, thumbnailPath, durationSec } = work.rendered!;
      move("rendering", { status: "checking", attempts: 1, filePath, thumbnailPath, durationSec });
      say(`Rendered "${v.title}"`);
    },

    async checking() {
      const v = current();
      if (!work.voiced || !v.filePath || !existsSync(v.filePath)) return move("checking", { status: "rendering" });
      const ok = await settled("checking", v.script!);
      if (!ok) return;
      if (ok.script !== v.script) return move("checking", { status: "voicing" });
      const media = await d.inspectMedia(v.filePath, work.voiced.narration);
      const checked = verdict([...mediaChecks(channel, v.script!, work.voiced.narration, media), await paceCheck(channel, v.script!, work.voiced.narration, d), ...ok.checks], work.voiced.narration);
      if (checked.reasons.length) return secondChance("checking", checked.reasons, checked.fix, checked.checks);
      const status = channel.autonomy.reviewFinishedVideo ? "review" : "ready";
      move("checking", { status, quality: { passed: true, checks: checked.checks }, durationSec: media.durationSec, error: null });
      rmSync(file, { force: true });
      say(`"${v.title}" passed all ${checked.checks.length} checks and is ${status === "review" ? "waiting for your review" : "ready to schedule"}`);
    },
  };

  let next: { retryAt: number; outages: number } | undefined;
  try {
    if (current().attempts >= MAX_ATTEMPTS) { fail(`Stopped after ${MAX_ATTEMPTS} tries at ${current().status}. ${current().error ?? "The app closed unexpectedly each time."}`); return current(); }
    move(current().status, { attempts: current().attempts + 1 });
    // Every pass moves the status forward or uses up the single second chance, so this ends; the cap is a safety net.
    for (let i = 0; i < 20 && WORKING.includes(current().status); i++) {
      const at = current().status;
      try { await stages[at]!(); }
      catch (e) { if (!(e instanceof QualityError)) throw e; secondChance(at, e.reasons, "script"); }
      if (i === 19 && WORKING.includes(current().status)) fail("Production kept going in circles");
    }
  } catch (e) {
    if (e instanceof Stopped) return current();
    const message = (e as Error).message, v = current();
    if (!WORKING.includes(v.status)) return v;
    const outage = isOutage(message), outages = outage ? lease.outages + 1 : 0;
    if (outage ? outages > MAX_OUTAGES : v.attempts >= MAX_ATTEMPTS) fail(`${message} (while ${v.status})`);
    else {
      const wait = outage ? Math.min(60, 2 ** outages) : 2 ** v.attempts;
      next = { retryAt: d.now().getTime() + wait * MINUTE, outages };
      store.update("videos", { id: videoId, status: v.status }, { error: `Trying again in ${wait} min: ${message}`.slice(0, 1500), attempts: outage ? v.attempts - 1 : v.attempts, updatedAt: d.now().toISOString() });
      say(`Problem while ${v.status} "${v.title}", trying again in ${wait} min: ${message}`.slice(0, 600), "warn");
    }
  } finally {
    lease.release(next);
    if (!WORKING.includes(current().status)) store.sql.prepare("DELETE FROM settings WHERE key = ?").run(`studio:progress:${videoId}`);
  }
  return current();
}

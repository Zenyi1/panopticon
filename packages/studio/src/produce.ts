import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { videoDir, type ChannelConfig, type Narration, type Script, type Store, type Video, type VideoStatus } from "@pan/core";
import { judge, judgedPart, mediaChecks, similarityChecks, verdict, durationCheck, type Check } from "./checks.ts";
import { withDefaults, type StudioDeps } from "./deps.ts";
import { takeLease } from "./lease.ts";
import { hashOf, lengthRange, recordPace } from "./text.ts";
import { lengthProblem, QualityError, repair, tidy, writeContext, writeScript, type Draft } from "./write.ts";

const WORKING: VideoStatus[] = ["scripting", "voicing", "rendering", "checking"];
/** Tries at the same stage, counting crashes, before giving up. */
export const MAX_ATTEMPTS = 4;
/** Claude or the voice being unavailable is not the video's fault, so waiting for them is allowed for about two days. */
const MAX_OUTAGES = 50;
const MINUTE = 60_000;
const isOutage = (m: string) => /claude (exited|error|timed out)|ENOENT|not set up on this computer|could not start|ENOSPC|EAI_AGAIN/i.test(m);

/** Progress that must survive a crash, next to the video's files. */
interface Work { draft?: Draft; /** notes for the one automatic rewrite */ redo?: string[]; redone?: boolean; speed?: number; fits?: number; judged?: { key: string; checks: Check[] }; voiced?: { key: string; narration: Narration }; rendered?: { key: string; filePath: string; thumbnailPath: string; durationSec: number } }

class Stopped extends Error {}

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
    else { save({ redone: true, redo: reasons, draft: undefined, fits: 0, speed: undefined }); move(from, { ...report, status: "scripting", attempts: 0 }); }
  };
  /** Judging is paid for once per version of the text. */
  const contentChecks = async (s: Script) => {
    const key = judgedPart(channel, s), similar = similarityChecks(store, channel, videoId, s);
    if (similar.some((x) => !x.passed) && !work.judged) return similar;
    if (work.judged?.key !== key) save({ judged: { key, checks: await judge(channel, s, d) } });
    return [...similar, ...work.judged!.checks];
  };

  const stages: Record<string, () => Promise<void>> = {
    async scripting() {
      const v = current();
      let script: Script;
      if (work.redo && v.script) {
        script = await repair(store, channel, await writeContext(store, channel, v, d), v.script, work.redo, d);
        // the notes are kept until the new text is stored, so a crash here repeats the rewrite instead of skipping it
      } else script = await writeScript(store, channel, v, d, work.draft, (draft) => save({ draft }));
      const checked = verdict(await contentChecks(script));
      if (checked.reasons.length) { move("scripting", { script, title: script.title }); return secondChance("scripting", checked.reasons, "script", checked.checks); }
      move("scripting", { script, title: script.title, status: "voicing", attempts: 1 });
      save({ redo: undefined, draft: undefined });
      say(`Wrote "${script.title}"`);
    },

    async voicing() {
      let script = current().script!;
      const { min, max } = lengthRange(channel), base = channel.voice.speed;
      for (;;) {
        const speed = work.speed ?? base, key = hashOf([script.beats.map((b) => [b.id, b.narration, b.holdSeconds]), channel.voice.id, speed, channel.language]);
        if (work.voiced?.key !== key || !existsSync(work.voiced.narration.wavPath)) {
          const narration = await d.narrate({ beats: script.beats, voice: { id: channel.voice.id, speed }, language: channel.language, outDir: dir });
          save({ voiced: { key, narration } });
          if (speed === base) recordPace(store, channel, script, narration.durationSec);
        }
        const sec = work.voiced!.narration.durationSec;
        if (sec >= min && sec <= max) break;
        const fits = work.fits ?? 0;
        if (fits >= 3) return secondChance("voicing", [lengthProblem(store, channel, script, sec)], "script", [durationCheck(channel, sec)]);
        // A near miss is solved by reading slightly faster or slower; anything more would be audible, so the text changes.
        const nudged = speed * (sec / (sec < min ? min + 2 : max - 2));
        if (Math.abs(nudged / base - 1) <= 0.07) { save({ fits: fits + 1, speed: Number(nudged.toFixed(3)) }); continue; }
        say(`"${script.title}" came out at ${sec.toFixed(0)} s; adjusting the text`);
        script = tidy(await repair(store, channel, await writeContext(store, channel, current(), d), script, [lengthProblem(store, channel, script, sec)], d), channel);
        save({ fits: fits + 1, speed: undefined });
        move("voicing", { script, title: script.title });
      }
      // Text changed for length has not been judged yet; find out before the expensive render.
      const checked = verdict(await contentChecks(script));
      if (checked.reasons.length) return secondChance("voicing", checked.reasons, "script", checked.checks);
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
      const media = await d.inspectMedia(v.filePath, work.voiced.narration);
      const checked = verdict([...mediaChecks(channel, v.script!, work.voiced.narration, media), ...await contentChecks(v.script!)], work.voiced.narration);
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

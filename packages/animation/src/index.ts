import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Narration, SceneSpec, Script } from "@pan/core";
import { parseCue, cueInNarration, walkCues } from "./engine/cues.ts";
import { describe, explain } from "./engine/schema.ts";
import { layoutProblems } from "./engine/layout.ts";
import { activityOf, type Activity } from "./engine/activity.ts";
import { renderVideo as render, stillCanvas } from "./engine/render.ts";
import { getStyle, STYLES } from "./styles/index.ts";

export const listStyles = () => STYLES.map(({ id, name, description }) => ({ id, name, description }));

/** Everything the script writer needs to direct this style. */
export function describeStyle(styleId: string): string {
  const st = getStyle(styleId), shapes = new Map<string, string>(), common = new Set(["mood", "transition", "sounds", "captions"]);
  const any = st.scenes[0]!.schema as any;
  const shape = (s: any) => Object.entries(s.def.shape as Record<string, any>);
  const line = ([k, v]: [string, any]) => { const d = describe(v, shapes); return `  ${d.endsWith("?") ? `${k}?: ${d.slice(0, -1)}` : `${k}: ${d}`}`; };
  const commonText = shape(any).filter(([k]) => common.has(k)).map(line).join("\n");
  const scenes = st.scenes.map((s) => `### ${s.id}\n${s.summary}\nparams:\n${shape(s.schema).filter(([k]) => !common.has(k)).map(line).join("\n")}\nexample${s.examples.length > 1 ? "s" : ""}:\n${s.examples.map((e) => JSON.stringify({ template: s.id, params: e })).join("\n")}`).join("\n\n");
  return `# ${st.name} (${st.id})
${st.description}

## How shots work
Each beat is one scene: { template, params }, lasting as long as its narration. \`stage\` can cut to other pictures inside a beat with \`shots\`. The frame is 1080x1920. Positions are percent of the frame: x 0 left..100 right, y 0 top..100 bottom. Captions occupy y 65..78 and are added for you, so keep faces, labels and key action in y 10..62 and x 6..88; feet may stand at y 60..64.
\`At\` is when something happens: words quoted from that beat's narration ("the door opened", optionally "the door opened +0.4" seconds), or 0..1 of the shot. Prefer quoted words: action landing on the word is what makes it feel directed.
Sound: whatever is drawn already makes its own noise, on time (steps, doors, stamps, things popping in). Use \`sounds\` only for what is heard but not seen, at most one or two in a beat. The music is written for the episode from each beat's \`music\` (or \`mood\` when there is none): it changes at the beat where its mood or energy changes, builds by itself, and stops dead just before the biggest moment.
Notation: a..b=c is a number range with default c; \`?\` is optional; a|b|c=a is a choice; text(n) is at most n characters. Numbers outside a range are clamped. Unknown parameter names are errors.

${st.guide.trim()}

Colour names come from the channel's theme, whose keys are: ${st.themeHelp}.

## Accepted by every template
${commonText}

## Templates
${scenes}

## Shared shapes
${[...shapes].map(([k, v]) => `${k} = ${v}`).join("\n")}
`;
}

/** Problems in words the script writer can act on, including lettering and actors the viewer would not see; [] when all is well. */
export function validateScript(styleId: string, script: Script): string[] {
  const st = STYLES.find((s) => s.id === styleId);
  if (!st) return [`unknown style "${styleId}"; use one of ${STYLES.map((s) => s.id).join(", ")}`];
  const out: string[] = [], seen = new Set<string>();
  if (!Array.isArray(script?.beats) || !script.beats.length) return ["script has no beats"];
  if (script.beats.length > 60) out.push("script has more than 60 beats");
  script.beats.forEach((b, i) => {
    const where = `beat ${i + 1} (${b.id})`;
    if (seen.has(b.id)) out.push(`${where}: beat id is used twice`);
    seen.add(b.id);
    const def = st.scenes.find((s) => s.id === b.scene?.template);
    if (!def) { out.push(`${where}: "${b.scene?.template}" is not a scene in ${st.id}; use one of ${st.scenes.map((s) => s.id).join(", ")}`); return; }
    const params = b.scene.params ?? {};
    if (JSON.stringify(params).length > 24_000) { out.push(`${where} ${def.id}: params are too large (24 kB at most)`); return; }
    const r = def.schema.safeParse(params);
    if (!r.success) out.push(...explain(def.schema, params, r.error.issues).map((m) => `${where} ${def.id}: ${m}`));
    else {
      ((r.data as any).shots ?? []).forEach((c: any, k: number) => { if (!c.scene) return; const d = st.scenes.find((s) => s.id === c.scene.template), at = `${where} ${def.id}: shots[${k}].scene`; if (!d) { out.push(`${at}: "${c.scene.template}" is not a scene in ${st.id}; use one of ${st.scenes.map((s) => s.id).join(", ")}`); return; } if (c.scene.params?.shots) out.push(`${at}: shots cannot be nested`); const q = d.schema.safeParse(c.scene.params); if (!q.success) out.push(...explain(d.schema, c.scene.params, q.error.issues).map((m) => `${at} ${d.id}: ${m}`)); });
    }
    walkCues(params, (c, path) => { if (typeof c === "string" && !cueInNarration(b.narration, c)) out.push(`${where} ${def.id}: ${path} "${parseCue(c).phrase}" is not spoken in this beat's narration; quote its exact words or use a number 0..1`); });
  });
  const run = script.beats.findIndex((b, i) => i >= 2 && b.scene?.template !== "stage" && b.scene?.template === script.beats[i - 1]!.scene?.template && b.scene?.template === script.beats[i - 2]!.scene?.template);
  if (run >= 0) out.push(`beats ${run - 1} to ${run + 1} all use "${script.beats[run]!.scene.template}"; vary the staging`);
  return out.length ? out : layoutProblems(st, script); // staging can only be checked once everything parses
}

/** How lively the finished pictures are. Draws the video small and fast: allow about a quarter of a second per second of video. */
export async function measureActivity(styleId: string, script: Script, narration: Narration): Promise<Activity> { return activityOf(getStyle(styleId), script, narration); }
export type { Activity };

export async function renderVideo(o: { script: Script; narration: Narration; styleId: string; theme: Record<string, string>; seed: string | number; outDir: string; onProgress?: (fraction: number) => void }): Promise<{ filePath: string; thumbnailPath: string; durationSec: number }> {
  return render(getStyle(o.styleId), { ...o, seed: String(o.seed) });
}

export async function renderStill(o: { scene: SceneSpec; styleId: string; theme: Record<string, string>; seed: string | number; t: number; outPath: string }): Promise<void> {
  const c = stillCanvas(getStyle(o.styleId), o.scene, o.theme, String(o.seed), o.t);
  mkdirSync(dirname(o.outPath), { recursive: true });
  writeFileSync(o.outPath, /\.jpe?g$/i.test(o.outPath) ? await c.encode("jpeg", 90) : await c.encode("png"));
}

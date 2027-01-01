import { addPan, buf, edge, filter, gen, hit, mallet, midi, pad, reverb, SR, thump, white } from "../../audio/dsp.ts";
import { noise, rng, TAU } from "../../engine/math.ts";
import type { MusicCtx } from "../../engine/style.ts";

/** Low drones, wind and a slow broken music box. Key, motif and spacing come from the seed. */
export const music = (c: MusicCtx): [Float32Array, Float32Array] => {
  const L = buf(c.dur), R = buf(c.dur), r = rng("ink-music", c.seed), root = r.int(33, 40), scale = r.pick([[0, 2, 3, 5, 7, 8, 11], [0, 1, 3, 5, 7, 8, 10], [0, 2, 3, 6, 7, 8, 11]]), deg = (d: number) => root + 24 + scale[((d % 7) + 7) % 7]! + 12 * Math.floor(d / 7);
  const loud = (t: number) => 1 - c.mood("silence", t) * 0.93;
  for (let t = 0; t < c.dur; t += 7.5) {
    const dread = c.mood("dread", t + 3) + c.mood("panic", t + 3), sad = c.mood("sorrow", t + 3), g = loud(t + 3);
    addPan(L, R, pad(midi(root), 9, r.int(1, 999), 0.9), t, 0.5 * g, -0.2); addPan(L, R, pad(midi(root + (sad > 0.5 ? 3 : 7)), 9, r.int(1, 999), 1), t, 0.26 * g, 0.3);
    if (dread > 0.3) { addPan(L, R, pad(midi(root + 13), 8.5, r.int(1, 999), 0.7), t, 0.2 * dread * g, 0.5); addPan(L, R, pad(midi(root + 18), 8.5, r.int(1, 999), 0.6), t + 1, 0.13 * dread * g, -0.5); }
    if (sad > 0.3) for (const [i, d] of [0, 2, 4].entries()) addPan(L, R, pad(midi(deg(d + r.pick([0, 0, 3]))), 7, r.int(1, 999), 0.8), t + i * 0.3, 0.12 * sad, i * 0.4 - 0.4);
  }
  const w = white(c.seed || 1), wind = filter("bp", gen(c.dur, () => w()), (t) => 330 + 210 * noise(t * 0.24, c.seed) + 90 * noise(t * 0.9, c.seed + 1), 3);
  for (let i = 0; i < wind.length; i++) { const t = i / SR; wind[i]! *= 0.2 + 0.16 * noise(t * 0.33, c.seed + 2); }
  addPan(L, R, wind, 0, 0.55, 0.1);
  const motif = Array.from({ length: r.int(4, 6) }, () => r.int(0, 8)), beat = r.range(0.62, 0.95);
  for (let t = 1.2, i = 0; t < c.dur - 1; i++) {
    const m = (c.mood("calm", t) + c.mood("uneasy", t) + c.mood("sorrow", t) * 1.1) * loud(t), d = motif[i % motif.length]! + (r.chance(0.12) ? 1 : 0), f = midi(deg(d) + 12) * (1 + noise(t * 0.8, 4) * 0.006);
    if (m > 0.2) addPan(L, R, mallet(f, 1.9, 0.25), t, 0.2 * m, noise(i * 1.7, 2) * 0.7);
    t += beat * (i % motif.length === motif.length - 1 ? r.range(3, 5) : r.pick([1, 1, 2]));
  }
  for (let t = 0.3; t < c.dur - 0.5;) { const p = c.mood("panic", t), d = c.mood("dread", t); if (p > 0.4) { addPan(L, R, thump(92, 44, 0.07), t, 0.75 * p); addPan(L, R, gen(0.12, (x) => Math.sin(TAU * midi(root + 12) * x) * hit(x, 0.004, 0.05) * edge(x, 0.12, 0.002, 0.02)), t + 0.2, 0.3 * p, 0.3); t += 0.4; } else if (d > 0.4) { addPan(L, R, thump(72, 40, 0.09), t, 0.7 * d); addPan(L, R, thump(64, 37, 0.08), t + 0.27, 0.5 * d); t += 1.25; } else t += 0.5; }
  // tension: a bed that thickens as the video goes on, and a climb into every scare
  const grow = (t: number) => 0.25 + 0.75 * (t / c.dur) ** 1.4;
  for (let t = 0; t < c.dur; t += 5) { const g = grow(t + 2.5) * loud(t + 2.5) * (1 - c.mood("calm", t + 2.5) * 0.7); addPan(L, R, pad(midi(root + 12 + Math.min(5, Math.floor((t / c.dur) * 6))), 6.5, r.int(1, 999), 1.1), t, 0.3 * g, 0.2); addPan(L, R, pad(midi(root + 25), 6.5, r.int(1, 999), 0.8), t, 0.1 * g, -0.4); }
  let last = -9; for (const h of c.hits) {
    if (h - last < 2.2) continue; const len = Math.min(3.2, h - Math.max(0, last)); last = h; if (len < 1) continue; const f0 = midi(root + 24), w2 = white(Math.round(h * 100) + 1);
    const climb = gen(len, (t) => { const u = t / len, trem = 0.55 + 0.45 * Math.sin(TAU * (5 + 9 * u) * t), ph = TAU * f0 * (t + 0.35 * u * t); return (Math.sin(ph) + 0.6 * Math.sin(ph * 1.06) + 0.4 * Math.sin(ph * 2.01) + w2() * 0.25 * u) * u * u * trem * edge(t, len, 0.05, 0.03); });
    addPan(L, R, climb, h - len, 0.42, 0);
  }
  reverb(L, R, 0.24, 0.86, 0.5);
  return [L, R];
};

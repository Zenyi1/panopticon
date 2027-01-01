#!/usr/bin/env python3
"""Rebuilds the sound set in this folder from a checkout of VSCO 2: Community Edition (CC0).
   git clone https://github.com/sgossner/VSCO-2-CE ; python3 -I pack.py VSCO-2-CE
Each instrument becomes one Opus file with its recordings end to end; index.json says where each starts."""
import glob, json, os, re, subprocess, sys
import numpy as np
SRC, OUT, SR = sys.argv[1], os.path.dirname(os.path.abspath(__file__)), 48000
S, W, P, M = "Strings/", "Woodwinds/", "VSCO 1 Percussion/", "Miscellania Raw/"
# name: (glob, seconds kept, notes used, takes per note); notes None = struck things without a pitch to play
def notes(s): return s.split()
TUNED = {
  "cello-long": (S+"Cello Section/susvib/susvib_{}_v1_*", 6, notes("C1 G1 D2 A2 E3 B3"), 1),
  "cello-trem": (S+"Cello Section/trem/trem_{}_v2_*", 4, notes("C1 G1 D2 A2 E3 B3"), 1),
  "cello-short": (S+"Cello Section/spic/spic_{}_v2_*", 0.9, notes("C1 E1 G1 B1 D2 F2 A2 C3 E3"), 2),
  "cello-pizz": (S+"Cello Section/pizzT/pizzT_{}_v2_*", 1.3, notes("C1 E1 G1 B1 D2 F2 A2 C3"), 2),
  "bass-long": (S+"Solo Contrabass/SusVib/BKCtbss_SusVib_{}_v1_*", 6, notes("F#0 A#0 D1 F#1 A1"), 1),
  "bass-pizz": (S+"Solo Contrabass/Pizz/BKCtbss_Pizz_{}_v1_*", 1.8, notes("E0 G0 A#0 D1 F#1 A1 C#2"), 2),
  "violin-long": (S+"Violin Section/susVib/VlnEns_susVib_{}_v1*", 4.5, notes("G2 B2 F#3 C4 G4"), 1),
  "violin-trem": (S+"Violin Section/Trem/VlnEns_Trem_{}_v1*", 4, notes("G2 D3 A3 E4 B4"), 1),
  "violin-short": (S+"Violin Section/Spic/VlnEns_Spic_{}_v2_*", 0.7, notes("G2 B2 D3 F#3 A3 C4 E4 G4"), 2),
  "violin-pizz": (S+"Violin Section/Pizz/VlnEns_Pizz_{}_v2_*", 1.0, notes("G2 B2 D3 F#3 A3 C4 E4 G4 B4"), 2),
  "harp": (S+"Harp/KSHarp_{}_*", 2.8, notes("G1 D2 A2 E3 B3 F4 C5 G5 D6"), 1),
  "tuba": ("Brass/Tuba/stac/Tuba3_stac_{}_v2_*", 0.8, notes("A#0 D#1 F1 A#1 D2 F2"), 2),
  "trumpet-mute": ("Brass/Trumpet/harmonM-sus/*_{}_v3_*", 1.6, notes("A#2 D#3 G#3 D4 F4"), 1),
  "trumpet": ("Brass/Trumpet/stac/*_{}_v2_*", 0.7, notes("A2 D#3 A#3 D4 F4"), 1),
  "trombone-fall": ("Brass/OldTrombone/Fall/Trombone_Fall_{}_1*", 1.6, notes("G1 A#1 D2 F2 A#2"), 1),
  "bassoon": (W+"Bassoon/stac/PSBassoon_{}_v2_*", 0.6, notes("A#0 D1 F1 A1 C2 E2 G2 C3"), 2),
  "clarinet": (W+"Clarinet/stac/DCClar_stac_{}_v2_*", 0.6, notes("D2 F2 A#2 D3 F3 A#3 D4 F4"), 2),
  "clarinet-long": (W+"Clarinet/susLong/DCClar_susLong_{}_v2_*", 2.6, notes("D2 F2 A#2 D3 F3 A#3 D4"), 1),
  "piano": ("Keys/Upright Nr1/UR1_{}_mf_*", 4, notes("C1 G1 C2 G2 C3 G3 C4 G4 C5 G5 C6"), 1),
  "glock": ("Percussion/Glock/glock_medium_{}.wav", 2.4, notes("G4 C5 G5 C6 G6"), 1),
  "marimba": ("Percussion/Marimba/Marimba_hit_Outrigger_{}_*", 1.6, notes("F1 C2 G2 B2 F3 C4 G4 B4 F5 C6"), 1),
  "xylophone": ("Percussion/Xylo/Xylo_Medium_{}_*", 0.9, notes("G3 C4 G4 C5 G5 C6"), 1),
}
V = P+"varMetal/various/"; D = P+"varWood/"; B = P+"drums/bass/"; Y = P+"varMetal/Cymbals/susp/"; G = P+"varMetal/Gong/"; T = "Percussion/Timpani/"; N = P+"drums/snare/drum1/"; E = P+"drums/other/ethnic/giant/"
STRUCK = {
  "bass-drum": ([B+"bdrum_fff_1.wav", B+"bdrum_ff_1.wav", B+"bdrum3_fff_1.wav"], 2.6), "bass-drum-soft": ([B+"bdrum_mp_1.wav", B+"bdrum_mp_2.wav", B+"bdrum3_mp_1.wav"], 1.8), "bass-drum-mute": ([B+"bdrum_muted_ff_1.wav", B+"bdrum_muted_fff_1.wav", B+"bdrum_muted_mf_1.wav"], 0.9), "bass-drum-roll": ([B+"bdrum_roll1.wav"], 4),
  "big-drum": ([E+"mallet/EthnicLargeMallet_hit_ff_1.wav", E+"mallet/EthnicLargeMallet_hit_ff_2.wav", E+"mallet/EthnicLargeMallet_hit_f_1.wav"], 1.8),
  "timpani": ([T+f"Timpani{i}_Hit_v3_rr1_Sum.wav" for i in (1, 2, 3, 4, 5)], 2.4), "timpani-roll": ([T+"Rolls/Timpani2_Roll_v3_rr1_Sum.wav", T+"Rolls/Timpani4_Roll_v3_rr1_Sum.wav"], 4),
  "gong": ([G+"gong_hit_mf.wav", G+"gong_hit_ff.wav"], 5), "gong-scrape": ([G+"gong_scrape_1.wav", G+"gong_scrape_2.wav", G+"gong_scrape_3.wav"], 3),
  "cymbal": ([Y+"susp_hit_softmall_f.wav", Y+"susp_hit_woodmall_f.wav"], 3), "cymbal-swell": ([Y+"susp_hit_softmall_roll2_cresc.wav", Y+"susp_hit_woodmall_roll_cresc.wav"], 6), "cymbal-scrape": ([Y+"susp_FX_scrape_1.wav", Y+"susp_FX_scrape_2.wav", Y+"susp_FX_scrape_3.wav"], 2),
  "glass": ([M+f"Misc 1/glass_break{i}.wav" for i in ("", 2, 4, 6)], 1.4), "metal": ([M+f"Misc 1/metal_hit{i}.wav" for i in (1, 3, 5, 8, 11)], 1.6), "chain": ([M+"Misc 1/chain_grind.wav"], 2), "stone-scrape": ([M+"Misc 1/brick_scrape.wav", M+"Misc 1/brick_scrape2.wav"], 1.6), "bubbles": ([M+"Misc 1/bubbles.wav", M+"Misc 1/bubbles2.wav"], 1.4),
  "finger-cymbal": ([V+"Fing_Cymb.wav"], 2), "agogo": ([V+"agogoBell_mf1.wav", V+"agogoBell2_mf_1.wav"], 0.9), "cowbell": ([V+"cowbell_mf_1.wav", V+"cowbell_mf_2.wav"], 0.6), "flexatone": ([V+"flexatone1.wav", V+"flexatone2.wav", V+"flexatone_fast.wav", V+"flexatone_long.wav"], 1.6), "bell-tree": ([V+"bell_tree_scrape1.wav", V+"bell_tree_scrape2.wav"], 2.6), "wind-chimes": ([V+"windchimes_fastAsc1.wav", V+"windchimes_desc1.wav"], 2.6), "cabasa": ([V+f"cabasa_{i}.wav" for i in (1, 2, 3, 4)], 0.3), "sleigh": ([V+"sleighbell1_hit_1.wav", V+"sleighbell1_hit_2.wav"], 0.5), "anvil": ([V+"brake_mf_1.wav", V+"brake_mp.wav"], 1.2),
  "claves": ([D+"claves_mf.wav", D+"claves_mf_2.wav", D+"claves_mf_3.wav"], 0.3), "guiro": ([D+"guiro_short.wav", D+"guiro_short2.wav", D+"guiro_short3.wav", D+"guiro_long.wav"], 0.9), "maraca": ([D+f"maraca{i}.wav" for i in (1, 2, 3, 4)], 0.25), "ratchet": ([D+"ratchet1.wav", D+"ratchet2.wav"], 1.5), "slapstick": ([D+"slapstick1.wav", D+"slapstick2.wav", D+"slapstick3.wav"], 0.5), "tambourine": ([D+"tambourine_Down.wav", D+"tambourine_up.wav", D+"tambourine_down_2.wav", D+"tambourine_up_2.wav"], 0.4), "vibraslap": ([D+"vibraslap1.wav", D+"vibraslap2.wav"], 1.8), "wood-click": ([D+"wood_click_mp.wav", D+"wood_click_f.wav", D+"wood_click_f2.wav", D+"wood_click2_mp.wav"], 0.35),
  "triangle": (["Percussion/temp/Triangle3-Hit_v1_rr1_Sum.wav", "Percussion/temp/Triangle6-Hit_v1_rr1_Sum.wav"], 1.8), "snare": ([N+"snare1_mp_1.wav", N+"snare1_mp_2.wav", N+"snare1_f_1.wav", N+"snare1_f_2.wav"], 0.5), "conga": ([f"Percussion/temp/Tumba-HitN_v{v}_rr{r}_Sum.wav" for v in (2, 3) for r in (1, 2)], 0.7),
}
def find(pat):
  hits = sorted(glob.glob(os.path.join(glob.escape(SRC), pat)))
  if not hits: print("missing", pat)
  return hits
def read(p):
  raw = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
  return np.frombuffer(raw, np.float32).copy()
NAMES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
def midi(n): m = re.match(r"([A-G]#?)(\d)", n); return NAMES[m[1]] + 12 * (int(m[2]) + 1)
def trim(x, sec, tuned):
  top = np.abs(x).max(); i = int(np.argmax(np.abs(x) > top * (0.03 if tuned else 0.04))); x = x[max(0, i - 96): max(0, i - 96) + int(sec * SR)]
  loud = np.nonzero(np.abs(x) > top * 0.0016)[0]; x = x[: loud[-1] + 1]
  n = min(len(x) // 3, int(0.09 * SR)); x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2; x[:48] *= np.linspace(0, 1, 48); return x
def tune(x, guess):
  """midi pitch near `guess` (a fraction), by how well the harmonics line up"""
  a = int(0.09 * SR) if len(x) > 0.5 * SR else int(0.03 * SR); y = x[a: a + int(1.2 * SR)]; y = y * np.hanning(len(y)); n = 1 << 19; f = np.abs(np.fft.rfft(y, n)); best = (0, guess)
  for c in np.arange(-0.6, 0.601, 0.02):
    hz = 440 * 2 ** ((guess + c - 69) / 12); s = sum(f[int(round(h * hz * n / SR))] for h in (1, 2, 3, 4) if h * hz < 9000)
    best = max(best, (float(s), float(guess + c)))
  return best
def drum(x):
  """the strongest partial of a kettledrum"""
  y = x[int(0.12 * SR): int(0.12 * SR) + SR]; y = y * np.hanning(len(y)); n = 1 << 19; f = np.abs(np.fft.rfft(y, n)); lo, hi = int(65 * n / SR), int(190 * n / SR); return 69 + 12 * np.log2((lo + int(np.argmax(f[lo:hi]))) * SR / n / 440)
def write(name, parts, rate):
  gap = np.zeros(int(0.08 * SR), np.float32); pcm = np.concatenate([np.concatenate([p, gap]) for p in parts]).astype(np.float32).tobytes()
  subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-c:a", "libopus", "-b:a", rate, "-map_metadata", "-1", "-fflags", "+bitexact", os.path.join(OUT, name + ".opus")], input=pcm, check=True)
def main():
  index = {}
  for name, (pat, sec, ns, takes) in TUNED.items():
    got = [(n, read(p)) for n in ns for p in find(pat.format(n))[:takes]]
    up = 0 if name in ("piano", "harp") else 12  # most of the library calls middle C "C3"
    parts, at, rows = [], 0, []
    for n, x in got:
      x = trim(x, sec, True); q = tune(x, midi(n) + up)[1]; x = x / np.abs(x).max() * 0.8
      rows.append([round(at / SR, 5), round(len(x) / SR, 4), round(q, 2)]); parts.append(x); at += len(x) + int(0.08 * SR)
    index[name] = rows; write(name, parts, "80k"); print(name, [f"{n}:{r[2] - midi(n) - up:+.2f}" for (n, _), r in zip(got, rows)])
  for name, (files, sec) in STRUCK.items():
    parts, at, rows = [], 0, []
    for p in files:
      x = trim(read(os.path.join(SRC, p)), sec, False); x = x / np.abs(x).max() * 0.8; rows.append([round(at / SR, 5), round(len(x) / SR, 4), round(drum(x), 2) if name.startswith("timpani") else 0]); parts.append(x); at += len(x) + int(0.08 * SR)
    index[name] = rows; write(name, parts, "88k")
  json.dump(index, open(os.path.join(OUT, "index.json"), "w"), separators=(",", ":"))
main()

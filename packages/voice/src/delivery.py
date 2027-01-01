"""How one narrator changes tone without becoming someone else.

A Kokoro voice is 256 numbers: the first half is how the voice sounds, the second half how it speaks (melody, rhythm).
A delivery keeps the narrator's sound, borrows some of another voice's way of speaking, and then sets pitch, melody
range and pace inside the model, before any audio exists, so nothing is stretched or shifted afterwards.
"""
import numpy as np

RATE = 24000
# semis: pitch against the narrator's normal; melody: 1 = as spoken; pace: 1 = the channel's speed; db: loudness;
# effort: pushes the model's own loudness curve; low / high: shelves in dB; before: pause when this tone begins;
# rest: length of the pause after a beat; lift: semitones the last word climbs
PLAIN = dict(semis=0.0, melody=1.0, pace=1.0, db=0.0, effort=0.0, low=0.0, high=0.0, before=0.0, rest=1.0, lift=0.0)
DELIVERIES = {
    "neutral": {},
    "hushed": dict(semis=-1.5, melody=0.7, pace=0.92, db=-4.0, effort=-1.0, low=-2.0, high=2.0, before=0.12, rest=1.3),
    "ominous": dict(semis=-3.5, melody=0.8, pace=0.87, db=-0.5, low=2.5, high=-1.5, before=0.15, rest=1.5),
    "urgent": dict(semis=1.5, melody=1.15, pace=1.13, db=1.0, effort=0.4, high=1.0, rest=0.6),
    "shocked": dict(semis=4.0, melody=1.4, pace=1.03, db=2.0, effort=0.8, high=1.5, before=0.22, rest=1.2),
    "excited": dict(semis=2.5, melody=1.35, pace=1.07, db=1.5, effort=0.5, high=1.0, rest=0.8),
    "deadpan": dict(semis=-1.0, melody=0.5, pace=0.96, rest=1.25),
    "warm": dict(semis=-0.5, melody=1.05, pace=0.95, db=-1.0, effort=-0.3, low=1.5, high=-1.5),
    "curious": dict(semis=1.5, melody=1.2, pace=0.99, lift=3.5),
}
# Whose way of speaking to borrow, and how much; "+" borrows a little of the sound as well. Chosen by measuring:
# a speaker-recognition model still has to hear the narrator.
BORROW = {
    "am": {"hushed": [("am_onyx", 0.7), ("+af_nicole", 0.2)], "ominous": [("am_onyx", 0.8)], "urgent": [("am_liam", 0.7)], "shocked": [("am_fenrir", 0.8)], "excited": [("am_fenrir", 0.6)], "deadpan": [("am_adam", 0.7)], "curious": [("am_puck", 0.5)]},
    "af": {"hushed": [("af_nicole", 0.6), ("+af_nicole", 0.3)], "ominous": [("af_kore", 0.7)], "urgent": [("af_sarah", 0.6)], "deadpan": [("af_bella", 0.8)], "curious": [("af_nova", 0.4)]},
    "bm": {"hushed": [("bm_lewis", 0.6), ("+af_nicole", 0.15)], "ominous": [("bm_lewis", 0.8)], "urgent": [("bm_daniel", 0.7)], "shocked": [("bm_fable", 0.5)], "excited": [("bm_fable", 0.5)], "deadpan": [("bm_daniel", 0.4)]},
    "bf": {"hushed": [("+af_nicole", 0.15)]},
}


def setting(name):
    return {**PLAIN, **DELIVERIES[name]}


def style_of(voices, voice, name):
    """The narrator's style table for this delivery: one row per text length."""
    own = np.asarray(voices[voice], dtype=np.float32).reshape(-1, 256)
    out = own.copy()
    for donor, share in BORROW.get(voice[:2], {}).get(name, []):
        half = slice(0, 128) if donor[0] == "+" else slice(128, 256)
        other = voices[donor.lstrip("+")]
        out[:, half] += share * (np.asarray(other, dtype=np.float32).reshape(-1, 256)[:, half] - own[:, half])
    return out


def reshape_pitch(f0, usual, goal, melody, lift, last):
    """What to add to the model's pitch curve (Hz, 0 where unvoiced) to move it from `usual` to `goal` and widen or flatten it."""
    gain = goal / usual * np.clip(f0 / usual, 0.6, 1.8) ** (melody - 1)
    if lift and last:
        a, b = last
        gain[a:b] *= 2 ** (lift * np.linspace(0, 1, b - a) ** 1.5 / 12)
        gain[b:] *= 2 ** (lift / 12)
    return np.where(f0 > 1, np.minimum(f0 * gain, 480) - f0, 0).astype(np.float32)


def level_of(audio):
    """Loudness of the spoken parts only."""
    n = len(audio) // 480
    e = (audio[:n * 480].reshape(-1, 480) ** 2).mean(1)
    return float(np.sqrt(e[e > e.max() * 1e-3].mean())) if n else 0.0


def finish(audio, d, level):
    """Equaliser and loudness. Works on the whole spectrum at once, so no word moves."""
    if d["low"] or d["high"]:
        f = np.fft.rfftfreq(len(audio), 1 / RATE)
        shelf = lambda at, x: 1 / (1 + (np.maximum(f, 1) / at) ** x)
        audio = np.fft.irfft(np.fft.rfft(audio) * 10 ** ((d["low"] * shelf(250, 4) + d["high"] * shelf(3500, -4)) / 20), len(audio)).astype(np.float32)
    now = level_of(audio)
    return audio * (level * 10 ** (d["db"] / 20) / now) if now > 0 and level > 0 else audio

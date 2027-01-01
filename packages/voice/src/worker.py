"""Speaks one script. Reads a JSON job on stdin, writes a wav, prints JSON with exact word times on stdout.

The Kokoro graph computes how many frames each phoneme lasts but does not export it. We add that tensor as a
second output, so word times come from the model itself rather than from guessing.
"""
import json
import os
import re
import sys

import numpy as np
import onnxruntime as rt
import soundfile as sf
from kokoro_onnx.tokenizer import Tokenizer

from delivery import finish, level_of, reshape_pitch, setting, style_of

RATE = 24000
DURATIONS = b"/encoder/Clip_output_0"
PITCH, EFFORT = b"/encoder/F0_proj/Conv_output_0", b"/encoder/N_proj/Conv_output_0"
CHUNK = 330  # phonemes per pass: long enough for steady prosody, well under the 510 limit
LEAD_IN, TAIL = 0.08, 0.35


def field(number, body):
    n, size = len(body), b""
    while True:
        size += bytes([(n & 127) | (128 if n > 127 else 0)])
        n >>= 7
        if not n:
            return bytes([number << 3 | 2]) + size + body


def fields(raw, at, end):
    """Walks one protobuf message: (field number, start of the field, start of its content, end)."""
    def number(i):
        n = shift = 0
        while True:
            n |= (raw[i] & 127) << shift
            shift += 7
            i += 1
            if raw[i - 1] < 128:
                return n, i
    while at < end:
        start = at
        tag, at = number(at)
        body = at
        if tag & 7 == 2:
            size, body = number(at)
            at = body + size
        else:
            at = {0: lambda: number(at)[1], 1: lambda: at + 8, 5: lambda: at + 4}[tag & 7]()
        yield tag >> 3, start, body, at


def without_sound(raw):
    """Only the operations that lead to word lengths, pitch and effort. Nearly all the time goes into the rest."""
    out = []
    for n, start, body, end in fields(raw, 0, len(raw)):
        if n != 7:
            out.append(raw[start:end])
            continue
        parts = list(fields(raw, body, end))
        nodes = []
        for m, a, b, z in parts:
            if m == 1:
                inside = list(fields(raw, b, z))
                nodes.append((a, [raw[x:y] for k, _, x, y in inside if k == 1], [raw[x:y] for k, _, x, y in inside if k == 2]))
        makes = {name: node for node in nodes for name in node[2]}
        todo, used = [DURATIONS, *(x[:-2] + b"_r" for x in (PITCH, EFFORT))], set()
        while todo:
            node = makes.get(todo.pop())
            if node and node[0] not in used:
                used.add(node[0])
                todo += node[1]
        out.append(field(7, b"".join(raw[a:z] for m, a, _, z in parts if m != 12 and (m != 1 or a in used))))
    return b"".join(out)


def load_model(path, threads, plan=False):
    """The voice model, or only its planning half: how long each sound lasts and at what pitch, in a tenth of the time."""
    with open(path, "rb") as f:
        raw = f.read()
    # Protobuf merges repeated messages, so appending a graph extends the model in place: word lengths and the pitch
    # curve become outputs, and whatever is given as pitch_add / effort_add is added before the sound is made.
    any_float = field(2, field(1, b"\x08\x01"))
    graph = field(12, field(1, DURATIONS) + any_float)
    for name, extra in ((PITCH, b"pitch_add"), (EFFORT, b"effort_add")):
        made, kept = b"\x12" + bytes([len(name)]) + name, name[:-2] + b"_r"
        if raw.count(made) != 1:
            raise SystemExit("this is not the voice model this program was written for")
        raw = raw.replace(made, made[:-2] + b"_r")
        graph += field(1, field(1, kept) + field(1, extra) + field(2, name) + field(4, b"Add"))
        graph += field(11, field(1, extra) + any_float) + field(12, field(1, kept) + any_float)
    if plan:
        raw = without_sound(raw)
    raw += field(7, graph)
    o = rt.SessionOptions()
    o.intra_op_num_threads, o.log_severity_level = threads, 3  # the planner leaves weights unused, which is worth no warning
    return rt.InferenceSession(raw, o, providers=["CPUExecutionProvider"])


# espeak writes some sounds differently from the notation Kokoro was trained on.
COMMON = [("aɪ", "I"), ("aʊ", "W"), ("dʒ", "ʤ"), ("eɪ", "A"), ("tʃ", "ʧ"), ("ɔɪ", "Y"), ("əl", "ᵊl"), ("r", "ɹ"), ("x", "k"), ("ç", "k"), ("ɐ", "ə"), ("ɬ", "l"), ("̃", ""), ("ʲ", ""), ("ʔ", "t")]
US = COMMON + [("oʊ", "O"), ("ɚ", "əɹ"), ("ɜːɹ", "ɜɹ"), ("ɜː", "ɜɹ"), ("ɪə", "iə"), ("ː", ""), ("ɾ", "T"), ("o", "ɔ")]
GB = COMMON + [("eə", "ɛː"), ("iə", "ɪə"), ("əʊ", "Q"), ("ɾ", "t"), ("oː", "ɔː"), ("ɚ", "ə")]


def convert(ph, lang):
    for a, b in GB if lang == "en-gb" else US if lang.startswith("en") else []:
        ph = ph.replace(a, b)
    return ph


def letters(s):
    return re.sub(r"[^\w]|[ˈˌː]", "", s)


def align(groups, alone):
    """Which word each phoneme group belongs to, when espeak joined or split words ("of the" -> one group)."""
    a = [(c, g) for g, s in enumerate(groups) for c in letters(s)]
    b = [(c, w) for w, s in enumerate(alone) for c in letters(s)]
    n, m = len(a), len(b)
    cost = np.zeros((n + 1, m + 1))
    cost[:, 0], cost[0, :] = np.arange(n + 1), np.arange(m + 1)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            cost[i, j] = min(cost[i - 1, j - 1] + (a[i - 1][0] != b[j - 1][0]), cost[i - 1, j] + 1, cost[i, j - 1] + 1)
    owner, i, j = [0] * n, n, m
    while i > 0:
        if j > 0 and cost[i, j] == cost[i - 1, j - 1] + (a[i - 1][0] != b[j - 1][0]):
            owner[i - 1] = b[j - 1][1]
            i, j = i - 1, j - 1
        elif j > 0 and cost[i, j] == cost[i, j - 1] + 1:
            j -= 1
        else:
            owner[i - 1] = b[max(j - 1, 0)][1]
            i -= 1
    return owner


def phonemes(tok, beat, lang):
    """The beat as a list of (character, word index or None)."""
    says = [w["say"] for w in beat["words"]]
    text = " ".join(says)
    out = tok.phonemize(text, lang).split()
    parts = [(p, w) for w, s in enumerate(says) for p in s.split() if letters(p)]
    groups = [g for g in out if letters(g)]
    if len(groups) == len(parts):
        owners = iter([w for _, w in parts])
        chars = []
        for g in out:
            w = next(owners) if letters(g) else None
            chars += [(c, w if c.isalnum() or c in "ˈˌ" else None) for c in convert(g, lang)] + [(" ", None)]
        return chars[:-1]
    alone = [tok.phonemize(p, lang) for p, _ in parts]
    owner, at, chars = align(groups, alone), 0, []
    for g in out:
        k = len(letters(g))
        mine = owner[at:at + k]
        at += k
        run, prev = "", None
        spans = []
        li = 0
        for c in g:
            w = mine[min(li, k - 1)] if k and (letters(c) or c in "ˈˌ") else prev
            if letters(c):
                li += 1
            if w != prev and run:
                spans.append((run, prev))
                run = ""
            run, prev = run + c, w
        spans.append((run, prev))
        for s, w in spans:
            chars += [(c, parts[w][1] if w is not None and (c.isalnum() or c in "ˈˌ") else None) for c in convert(s, lang)]
        chars.append((" ", None))
    return chars[:-1]


def quietest(audio, a, b):
    """Sample index of the quietest 10 ms between a and b."""
    a, b, w = max(0, int(a)), min(len(audio), int(b)), RATE // 100
    if b - a <= w:
        return (a + b) // 2
    e = np.convolve(audio[a:b] ** 2, np.ones(w) / w, "valid")
    # prefer the middle of the silence when several places are equally quiet
    ok = np.flatnonzero(e <= e.min() + 1e-7)
    return a + int(ok[len(ok) // 2]) + w // 2


def heard(audio, spans):
    """The model counts closing silence into a word and places starts about 40 ms after the sound begins. Correct both."""
    step = RATE // 200
    n = len(audio) // step
    level = np.sqrt((audio[:n * step].reshape(-1, step) ** 2).mean(1))
    loud = level > level.max() * 10 ** (-38 / 20)
    before = 0
    for s in spans.values():
        a, b = int(s[0] // step), min(int(s[1] // step), n - 1)
        on = np.flatnonzero(loud[a:b + 1])
        if len(on):
            s[1] = min(s[1], (a + on[-1] + 1) * step + 0.02 * RATE)
        s[0] = min(max(before, s[0] - 0.04 * RATE), s[1])
        before = s[1]


def gap_after(text):
    t = text.rstrip("”\" ")
    return 0.34 if t.endswith("…") else 0.24 if t.endswith((".", "!", "?")) else 0.16 if t.endswith((",", ";", ":", "—")) else 0.03


def tighten(audio, spans, says):
    """The model rests about 0.4 s at every full stop. Take the middle out of pauses longer than the text needs."""
    order, parts, at, gone = list(spans), [], 0, 0
    moved = {order[0]: list(spans[order[0]])} if order else {}
    for a, b in zip(order, order[1:]):
        end, start = spans[a][1], spans[b][0]
        extra = int(start - end - max(0.12, gap_after(says[a])) * RATE)
        if extra > 0.02 * RATE:
            cut = int((end + start - extra) / 2)
            f = min(96, extra // 2)
            head = audio[at:cut].copy()
            if f and len(head) >= f:  # cross into the later part of the same silence, so the join cannot click
                ramp = np.linspace(0, 1, f, dtype=np.float32)
                head[-f:] = head[-f:] * (1 - ramp) + audio[cut + extra - f:cut + extra] * ramp
            parts.append(head)
            at, gone = cut + extra, gone + extra
        moved[b] = [spans[b][0] - gone, spans[b][1] - gone]
    return np.concatenate([*parts, audio[at:]]), moved


class Narrator:
    """One voice in all its deliveries."""
    SAMPLE = "ðə mˈɔɹnɪŋ tɹˈAn wəz lˈAt əɡˈɛn, sO ʃi wˈɔkt əlˈɔŋ ðə ɹˈɪvəɹ."
    NONE = np.zeros((1, 1, 1), dtype=np.float32)

    def __init__(self, path, threads, vocab, voices, voice, speed):
        self.speaker, self.make_planner, self.planner = load_model(path, threads), lambda: load_model(path, threads, plan=True), None
        self.voices, self.voice, self.speed, self.level = voices, voice, speed, None
        self.sample = [vocab[c] for c in self.SAMPLE if c in vocab]

    def feed(self, tokens, name, speed, pitch=NONE, effort=NONE):
        styles = style_of(self.voices, self.voice, name)
        return {
            "tokens": np.array([[0, *tokens, 0]], dtype=np.int64),
            # the rows for very short texts are weak, and a single short beat is often a pass of its own
            "style": styles[min(max(len(tokens), 60), len(styles)) - 1].reshape(1, -1),
            "speed": np.array([speed], dtype=np.float32), "pitch_add": pitch, "effort_add": effort,
        }

    def plan(self, tokens, name, speed):
        self.planner = self.planner or self.make_planner()
        frames, f0, _ = self.planner.run([DURATIONS.decode(), PITCH.decode()[:-2] + "_r", EFFORT.decode()[:-2] + "_r"], self.feed(tokens, name, speed))
        return np.asarray(frames).ravel(), f0

    def speak(self, tokens, *a):
        audio, frames = self.speaker.run(["audio", DURATIONS.decode()], self.feed(tokens, *a))
        audio, frames = np.asarray(audio, dtype=np.float32).ravel(), np.asarray(frames).ravel()
        if len(frames) != len(tokens) + 2 or abs(frames.sum() * 600 - len(audio)) > 1200 or not np.isfinite(audio).all():
            raise RuntimeError("the voice model returned timings that do not match its audio")
        return audio, frames

    def say(self, tokens, name, spoken, last):
        """`spoken` marks the tokens that show the pace, `last` is the token range of the final word."""
        if name == "neutral":
            return self.speak(tokens, name, self.speed)
        d, middle = setting(name), lambda f0: float(np.median(f0[f0 > 40])) if (f0 > 40).any() else 120.0
        mine = np.concatenate([[False], spoken, [False]])
        # How the narrator would normally say this very text decides what slower, lower and louder mean.
        normal, usual = self.plan(tokens, "neutral", self.speed)
        want, speed = normal[mine].sum() / d["pace"], self.speed * d["pace"]
        frames, f0 = self.plan(tokens, name, speed)
        for _ in range(4):
            off = frames[mine].sum() / want
            if abs(off - 1) < 0.02:
                break
            speed = min(2.0, max(0.5, speed * off))
            frames, f0 = self.plan(tokens, name, speed)  # the pitch curve below must belong to exactly this reading
        edge = np.concatenate([[0], np.cumsum(frames)]).astype(int) * 2
        add = reshape_pitch(f0.ravel(), middle(f0), middle(usual) * 2 ** (d["semis"] / 12), d["melody"], d["lift"], (edge[last[0] + 1], edge[last[1] + 1]))
        if self.level is None:
            self.level = level_of(self.speak(self.sample, "neutral", self.speed)[0])
        audio, frames = self.speak(tokens, name, speed, add.reshape(f0.shape), np.full((1, 1, 1), d["effort"], dtype=np.float32))
        return finish(audio, d, self.level), frames


def paced(chars):
    """Tokens of words with no pause after them: the model hides its rests inside the word before a comma or full stop."""
    rests = {chars[t - 1][1:] for t, (c, _, _) in enumerate(chars) if t and c in ".!?…,;:—"} | {next((x[1:] for x in reversed(chars) if x[1] is not None), None)}
    free = [w is not None and (w, k) not in rests for _, w, k in chars]
    return free if sum(free) >= 8 else [w is not None for _, w, _ in chars]


def main():
    job = json.load(sys.stdin)
    voices = np.load(job["voices"])
    if job["voice"] not in voices:
        raise SystemExit(f"unknown voice {job['voice']}")
    lang, tok = job["lang"], Tokenizer()
    narrator = Narrator(job["model"], job["threads"], tok.vocab, voices, job["voice"], job["speed"])

    beats = []
    for b in job["beats"]:
        chars = [(c, w) for c, w in phonemes(tok, b, lang) if c in tok.vocab] if b["words"] else []
        said = b["words"][-1]["say"] if b["words"] else ""
        if chars and chars[-1][0] not in ".!?…,;:—”":
            chars.append((",", None))  # an unfinished sentence runs on into the next shot
        beats.append({"id": b["id"], "hold": b["hold"], "words": b["words"], "chars": chars, "gap": gap_after(said) * setting(b["delivery"])["rest"], "delivery": b["delivery"]})

    # Group whole beats of one delivery into passes; split a very long beat at its punctuation, then at spaces.
    units = []
    for i, b in enumerate(beats):
        rest = b["chars"]
        while len(rest) > CHUNK:
            window = rest[:CHUNK]
            cut = max((k for k, (c, _) in enumerate(window) if c in ".!?…"), default=-1)
            if cut < CHUNK // 3:
                cut = max((k for k, (c, _) in enumerate(window) if c in ",;:—"), default=-1)
            if cut < CHUNK // 3:
                cut = max((k for k, (c, _) in enumerate(window) if c == " "), default=CHUNK - 1)
            units.append((i, rest[:cut + 1]))
            rest = rest[cut + 1:]
            while rest and rest[0][0] == " ":
                rest = rest[1:]
        if rest:
            units.append((i, rest))
    passes = []
    for u in units:
        if passes and beats[passes[-1][-1][0]]["delivery"] == beats[u[0]]["delivery"] and sum(len(x[1]) + 1 for x in passes[-1]) + len(u[1]) <= CHUNK:
            passes[-1].append(u)
        else:
            passes.append([u])

    # Every unit becomes one clip of speech with its word times.
    clips = {i: [] for i in range(len(beats))}
    for p in passes:
        chars = []
        for k, (i, cs) in enumerate(p):
            chars += ([(" ", None, k)] if k else []) + [(c, w, k) for c, w in cs]
        tokens = [tok.vocab[c] for c, _, _ in chars]
        final = [t for t, (_, w, k) in enumerate(chars) if w is not None and (k, w) == next((x[2], x[1]) for x in reversed(chars) if x[1] is not None)]
        audio, frames = narrator.say(tokens, beats[p[0][0]]["delivery"], paced(chars), (final[0], final[-1] + 1))
        edge = np.concatenate([[0], np.cumsum(frames)]) * (len(audio) / frames.sum())
        spans = {}
        for t, (c, w, k) in enumerate(chars):
            if w is not None:
                s = spans.setdefault((k, w), [edge[t + 1], edge[t + 2]])
                s[1] = edge[t + 2]
        heard(audio, spans)
        audio, spans = tighten(audio, spans, {(k, w): beats[p[k][0]]["words"][w]["say"] for k, w in spans})
        ranges = [[min(s[0] for (q, _), s in spans.items() if q == k), max(s[1] for (q, _), s in spans.items() if q == k)] for k in range(len(p))]
        for k, (i, _) in enumerate(p):
            a = max(0, ranges[k][0] - 0.12 * RATE) if k == 0 else quietest(audio, ranges[k - 1][1], ranges[k][0])
            b = min(len(audio), ranges[k][1] + 0.35 * RATE) if k == len(p) - 1 else quietest(audio, ranges[k][1], ranges[k + 1][0])
            a, b = int(a), int(b)
            clip = audio[a:b].copy()
            f = min(120, len(clip) // 2)
            clip[:f] *= np.linspace(0, 1, f)
            clip[len(clip) - f:] *= np.linspace(1, 0, f)
            clips[i].append((clip, (ranges[k][0] - a) / RATE, (ranges[k][1] - a) / RATE, {w: ((s[0] - a) / RATE, (s[1] - a) / RATE) for (q, w), s in spans.items() if q == k}))

    out, at, result, starts = [], 0.0, [], []

    def silence(sec):
        nonlocal at
        n = max(0, int(round(sec * RATE)))
        out.append(np.zeros(n, dtype=np.float32))
        at += n / RATE

    silence(LEAD_IN)
    trailing = LEAD_IN
    for i, b in enumerate(beats):
        words = [None] * len(b["words"])
        shot = at
        for n, (clip, first, last, spans) in enumerate(clips[i]):
            if n == 0:
                shot = max(at + first - 0.12, 0)
            for w, (s, e) in spans.items():
                words[w] = [at + s, at + e] if words[w] is None else [words[w][0], at + e]
            out.append(clip)
            at += len(clip) / RATE
            trailing = len(clip) / RATE - last
            if n < len(clips[i]) - 1:
                silence(max(0, 0.2 - trailing - clips[i][n + 1][1]))
        starts.append(shot)
        lead = clips[i + 1][0][1] if i + 1 < len(beats) and clips[i + 1] else 0
        after = beats[i + 1]["delivery"] if i + 1 < len(beats) else b["delivery"]
        pause = setting(after)["before"] if after != b["delivery"] and b["gap"] > 0.1 else 0  # never inside a sentence
        silence((max(0, b["gap"] + pause - trailing - lead) if clips[i] else 0) + b["hold"])
        prev = shot
        timed = []
        for w, t in zip(b["words"], words):
            s, e = t if t else (prev, prev)
            timed.append({"text": w["text"], "start": max(s, prev), "end": max(e, s, prev)})
            prev = timed[-1]["end"]
        result.append({"beatId": b["id"], "words": timed})
    silence(TAIL)
    audio = np.concatenate(out)
    ends = starts[1:] + [len(audio) / RATE]
    starts[0] = 0.0
    for r, s, e in zip(result, starts, ends):
        r["start"], r["end"] = s, e
    sf.write(job["out"], audio, RATE, subtype="FLOAT")
    print(json.dumps({"beats": result, "durationSec": len(audio) / RATE}))


if __name__ == "__main__":
    # espeak must find its own data on every platform; stdout is reserved for the result
    os.environ.pop("PYTHONPATH", None)
    main()

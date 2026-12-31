#!/usr/bin/env node
/**
 * Prepares this computer for narration: a private Python environment in .venv and the voice model in models/.
 * Safe to run again at any time; only what is missing or damaged is fetched. macOS, Linux and Windows.
 *   node packages/voice/setup.mjs [--force]
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const VENV = resolve(process.env.PAN_VENV_DIR ?? join(ROOT, ".venv"));
const MODELS = resolve(process.env.PAN_MODELS_DIR ?? join(ROOT, "models"));
const BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0";
const FILES = [
  { name: "kokoro-v1.0.onnx", size: 325532387, sha256: "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5" },
  { name: "voices-v1.0.bin", size: 28214398, sha256: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d" },
];
const PACKAGES = ["kokoro-onnx==0.7.0", "soundfile==0.14.0"];
const VERSIONS = ["3.12", "3.13", "3.11"];
const win = process.platform === "win32", mac = process.platform === "darwin";
const py = join(VENV, win ? "Scripts/python.exe" : "bin/python");

const stop = (m) => { console.error(`\n${m}`); process.exit(1); };
const quiet = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", timeout: 120_000 });
const loud = (cmd, args) => { const r = spawnSync(cmd, args, { stdio: "inherit" }); if (r.status !== 0) stop(`This step failed: ${cmd} ${args.join(" ")}${r.error ? ` (${r.error.message})` : ""}`); };
const works = () => existsSync(py) && quiet(py, ["-c", `import importlib.metadata as m, kokoro_onnx, soundfile, onnxruntime; assert m.version("kokoro-onnx") == "0.7.0"`]).status === 0;

function python() {
  if (works()) return console.log("Python environment: ready");
  console.log("Python environment: installing");
  const uv = quiet("uv", ["--version"]).status === 0;
  if (!existsSync(py) || quiet(py, ["--version"]).status !== 0) {
    if (uv) loud("uv", ["venv", "--clear", "--python", VERSIONS[0], VENV]);
    else {
      const tries = [...VERSIONS.map((v) => (win ? ["py", `-${v}`] : [`python${v}`])), ["python3"], ["python"]];
      const found = tries.find(([c, ...a]) => VERSIONS.includes((quiet(c, [...a, "-c", "import sys; print('%d.%d' % sys.version_info[:2])"]).stdout ?? "").trim()));
      if (!found) stop(`Python 3.12 is needed. ${mac ? "Install it with: brew install python@3.12" : win ? "Install it with: winget install Python.Python.3.12" : "Install python3.12 and python3.12-venv with your package manager"}\nor install uv (https://docs.astral.sh/uv), then run this again.`);
      loud(found[0], [...found.slice(1), "-m", "venv", "--clear", VENV]);
    }
  }
  if (uv) loud("uv", ["pip", "install", "--python", py, ...PACKAGES]);
  else loud(py, ["-m", "pip", "install", "--disable-pip-version-check", ...PACKAGES]);
  if (!works()) stop(`The Python environment does not start. Details:\n${quiet(py, ["-c", "import kokoro_onnx, soundfile"]).stderr}`);
}

const sha = (file) => new Promise((ok, no) => { const h = createHash("sha256"); createReadStream(file).on("data", (d) => h.update(d)).on("error", no).on("end", () => ok(h.digest("hex"))); });
const intact = async (file, f) => existsSync(file) && statSync(file).size === f.size && (await sha(file)) === f.sha256;

async function models() {
  mkdirSync(MODELS, { recursive: true });
  for (const f of FILES) {
    const to = join(MODELS, f.name), part = `${to}.part`;
    if (await intact(to, f)) { console.log(`${f.name}: ready`); continue; }
    console.log(`${f.name}: downloading ${Math.round(f.size / 1e6)} MB`);
    // An interrupted download continues; a damaged one starts over once.
    for (let i = 0; ; i++) {
      if (existsSync(part) && statSync(part).size >= f.size && !(await intact(part, f))) rmSync(part);
      if (!existsSync(part) || statSync(part).size < f.size) loud(win ? "curl.exe" : "curl", ["-fL", "--retry", "5", "--retry-delay", "2", "--connect-timeout", "30", "-C", "-", "--progress-bar", "-o", part, `${BASE}/${f.name}`]);
      if (await intact(part, f)) break;
      rmSync(part, { force: true });
      if (i) stop(`${f.name} does not match its checksum, so it was deleted. Try again later.`);
    }
    renameSync(part, to);
  }
}

if (process.argv.includes("--force")) rmSync(VENV, { recursive: true, force: true });
python();
await models();
if (quiet("ffmpeg", ["-version"]).status !== 0 || quiet("ffprobe", ["-version"]).status !== 0) stop(`ffmpeg is also needed. ${mac ? "Install it with: brew install ffmpeg" : win ? "Install it with: winget install Gyan.FFmpeg" : "Install ffmpeg with your package manager"}`);
console.log("Narration is ready.");

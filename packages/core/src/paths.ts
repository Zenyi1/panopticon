import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const CHANNELS_DIR = join(ROOT, "channels");
export const MODELS_DIR = join(ROOT, "models");
/** Everything generated at runtime. PAN_DATA_DIR lets tests and demos use a throwaway folder. */
export const dataDir = () => {
  const d = resolve(process.env.PAN_DATA_DIR ?? join(ROOT, "data"));
  mkdirSync(d, { recursive: true });
  return d;
};
export const videoDir = (videoId: string) => {
  const d = join(dataDir(), "videos", videoId);
  mkdirSync(d, { recursive: true });
  return d;
};

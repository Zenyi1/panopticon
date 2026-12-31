import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { CHANNELS_DIR } from "./paths.ts";
import { ChannelConfig } from "./types.ts";

export function loadChannels(dir = process.env.PAN_CHANNELS_DIR ?? CHANNELS_DIR): ChannelConfig[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort().map((f) => {
    let raw: unknown;
    try { raw = parse(readFileSync(join(dir, f), "utf8")); }
    catch (e) { throw new Error(`channels/${f} is not valid YAML: ${(e as Error).message}`); }
    const r = ChannelConfig.safeParse(raw);
    if (!r.success) throw new Error(`channels/${f} is invalid: ${r.error.message}`);
    if (`${r.data.id}.yaml` !== f) throw new Error(`channels/${f}: id "${r.data.id}" must match the file name`);
    return r.data;
  });
}
export function getChannel(id: string): ChannelConfig {
  const c = loadChannels().find((x) => x.id === id);
  if (!c) throw new Error(`unknown channel ${id}`);
  return c;
}

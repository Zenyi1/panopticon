import { ask as coreAsk, type Ask, type ChannelConfig, type Narration, type Script, type Store, type Traits } from "@pan/core";
import type { MediaReport } from "./media.ts";

export interface Activity { longestStaticSec: number; avgShotSec: number; changesPerMinute: number; /** second at which the longest still stretch begins */ quietestAt: number }

/** Everything outside this package. Real packages load only when first used, so tests can replace all of them. */
export interface StudioDeps {
  ask: Ask;
  chooseTraits(store: Store, channel: ChannelConfig, count: number): Traits[] | Promise<Traits[]>;
  describeStyle(styleId: string): string | Promise<string>;
  validateScript(styleId: string, script: Script): string[] | Promise<string[]>;
  measureActivity(styleId: string, script: Script, narration: Narration): Activity | Promise<Activity>;
  renderVideo(o: { script: Script; narration: Narration; styleId: string; theme: Record<string, string>; seed: string; outDir: string; onProgress?: (fraction: number) => void }): Promise<{ filePath: string; thumbnailPath: string; durationSec: number }>;
  narrate(o: { beats: Script["beats"]; voice: { id: string; speed: number }; language: string; outDir: string }): Promise<Narration>;
  inspectMedia(filePath: string, narration: Narration): Promise<MediaReport>;
  now(): Date;
}

export const withDefaults = (d: Partial<StudioDeps> = {}): StudioDeps => ({
  ask: coreAsk,
  chooseTraits: async (...a) => (await import("@pan/brain")).chooseTraits(...a),
  describeStyle: async (id) => (await import("@pan/animation")).describeStyle(id),
  validateScript: async (id, s) => (await import("@pan/animation")).validateScript(id, s),
  measureActivity: async (...a) => (await import("@pan/animation")).measureActivity(...a),
  renderVideo: async (o) => (await import("@pan/animation")).renderVideo(o),
  narrate: async (o) => (await import("@pan/voice")).narrate(o),
  inspectMedia: async (f, n) => (await import("./media.ts")).inspectMedia(f, n),
  now: () => new Date(),
  ...d,
});

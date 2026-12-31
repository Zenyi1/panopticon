/** The neighbouring packages, as this app uses them. Loaded only when needed; a missing one disables its buttons, not the dashboard. */
import type { ChannelConfig, Idea, Playbook, Store, Traits } from "@pan/core";

export type PublishPart = Pick<typeof import("@pan/publish"),
  "ensureAccounts" | "setRoute" | "routesFor" | "bufferSlotsLeft" | "markManuallyPosted" | "exportBundle" | "retryPost" | "mayBeLive" | "sendReply" | "connectionStatus" |
  "savedApps" | "saveGoogleApp" | "saveMetaApp" | "saveBufferKey" | "listBufferChannels" | "connectBufferChannel" | "beginConnection" | "completeConnection" | "connectInstagramToken">;
export interface BrainPart {
  chooseTraits(store: Store, channel: ChannelConfig, count: number, rng?: () => number, fixed?: Partial<Traits>): Traits[];
  /** 0 = a normal video for the channel, +0.5 clearly better, -0.5 clearly worse; null = too early to say. */
  scoreVideos(store: Store, channelId: string): { videoId: string; score: number | null }[];
  rollbackPlaybook(store: Store, channelId: string, version: number): Playbook;
}
export interface StudioPart { proposeIdeas(store: Store, channel: ChannelConfig, count: number): Promise<Idea[]>; retryVideo(store: Store, videoId: string): boolean }
export interface AnimationPart { listStyles(): { id: string; name: string; description: string }[] }
export interface Parts { publish: PublishPart; brain: BrainPart; studio: StudioPart; animation: AnimationPart }
export type PartName = keyof Parts;

export class Deps {
  private loaded: Partial<Parts>;
  private lastTry = new Map<PartName, number>();
  constructor(given: Partial<Parts>) { this.loaded = Object.fromEntries(Object.entries(given).filter(([, v]) => v)); }
  /** Undefined when the package is missing or broken. A failed import is tried again after a minute. */
  async get<K extends PartName>(name: K): Promise<Parts[K] | undefined> {
    if (!this.loaded[name] && Date.now() - (this.lastTry.get(name) ?? 0) > 60_000) {
      this.lastTry.set(name, Date.now());
      try { this.loaded[name] = await import(`@pan/${name}`); }
      catch (e) { console.warn(`dashboard: @pan/${name} is not available (${(e as Error).message.split("\n")[0]})`); }
    }
    return this.loaded[name];
  }
}

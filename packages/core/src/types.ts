/** Shared contracts. Every package depends on this file; change it only from the orchestrator. */
import { z } from "zod";

export const PLATFORMS = ["youtube", "tiktok", "instagram"] as const;
export const Platform = z.enum(PLATFORMS);
export type Platform = z.infer<typeof Platform>;

// ---------------------------------------------------------------- channels
/** Stored as channels/<id>.yaml. Human-owned: the system never edits these files itself. */
export const ChannelConfig = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  niche: z.string(),
  /** Editorial brief given to the writer: premise, audience, tone, what makes each episode different. */
  brief: z.string(),
  /** Things this channel must never do. */
  guardrails: z.array(z.string()).default([]),
  active: z.boolean().default(true),
  language: z.string().default("en-us"),
  /** Animation style id from @pan/animation. */
  style: z.string(),
  theme: z.record(z.string(), z.string()).default({}),
  voice: z.object({ id: z.string(), speed: z.number().min(0.5).max(2).default(1) }),
  /** Recurring structures the writer can choose between. Learning shifts weight among them. */
  formats: z.array(z.object({ id: z.string(), description: z.string() })).min(1),
  targetSeconds: z.object({ min: z.number(), max: z.number() }).default({ min: 75, max: 100 }),
  schedule: z.object({
    timezone: z.string().default("America/New_York"),
    /** Local HH:MM posting slots. */
    slots: z.array(z.string().regex(/^\d\d:\d\d$/)).min(1),
    /** 0 = Sunday. */
    days: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
  }),
  autonomy: z.object({
    /** An idea nobody answered is approved after this many hours. */
    autoApproveIdeasAfterHours: z.number().min(0).default(12),
    /** true = a finished video waits for a human before it is scheduled. */
    reviewFinishedVideo: z.boolean().default(false),
    autoReplySimpleComments: z.boolean().default(true),
  }).default({ autoApproveIdeasAfterHours: 12, reviewFinishedVideo: false, autoReplySimpleComments: true }),
  hashtags: z.array(z.string()).default([]),
  platforms: z.array(Platform).default([...PLATFORMS]),
});
export type ChannelConfig = z.infer<typeof ChannelConfig>;

// ---------------------------------------------------------------- script
/** One shot. `template` names a scene in the channel's style; `params` is validated by that scene's schema. */
export const SceneSpec = z.object({
  template: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
});
export type SceneSpec = z.infer<typeof SceneSpec>;

/** How a line is spoken. Omitted = the channel's normal voice. */
export const DELIVERIES = ["neutral", "hushed", "ominous", "urgent", "shocked", "excited", "deadpan", "warm", "curious"] as const;
/** What the music does under a line. Omitted = carry on from the previous beat. */
export const MOODS = ["none", "dread", "tension", "chase", "sneaky", "playful", "curious", "driving", "wonder", "triumph", "sad"] as const;

export const Script = z.object({
  title: z.string().max(100),
  description: z.string(),
  hashtags: z.array(z.string()).default([]),
  /** Each beat is spoken over one shot; the shot lasts as long as its narration (plus holdSeconds). */
  beats: z.array(z.object({
    id: z.string(),
    narration: z.string(),
    scene: SceneSpec,
    holdSeconds: z.number().min(0).max(5).default(0),
    delivery: z.enum(DELIVERIES).optional(),
    music: z.object({ mood: z.enum(MOODS), energy: z.number().min(0).max(1).default(0.5) }).optional(),
  })).min(1),
});
export type Script = z.infer<typeof Script>;

/** The levers we experiment with. Recorded on each video so results can be attributed. */
export const Traits = z.object({
  format: z.string(),
  hookType: z.string(),
  topicCluster: z.string(),
  pacing: z.enum(["slow", "medium", "fast"]),
  endingType: z.string(),
  slot: z.string().optional(),
});
export type Traits = z.infer<typeof Traits>;

// ---------------------------------------------------------------- voice
export interface WordTiming { text: string; start: number; end: number }
export interface BeatTiming { beatId: string; start: number; end: number; words: WordTiming[] }
/** Output of @pan/voice. All times are absolute seconds from the start of the video. */
export interface Narration { wavPath: string; durationSec: number; beats: BeatTiming[] }

// ---------------------------------------------------------------- records
export const IDEA_STATUSES = ["proposed", "approved", "rejected", "used"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];
export interface Idea {
  id: string; channelId: string; title: string; premise: string; traits: Traits;
  source: "system" | "user"; status: IdeaStatus;
  /** who decided: "user", "timeout" (nobody answered), or null while proposed */
  decidedBy: "user" | "timeout" | null;
  feedback: string | null;
  /** user can pin an idea to a posting time (ISO) */
  plannedFor: string | null;
  createdAt: string; decidedAt: string | null;
}

export const VIDEO_STATUSES = ["scripting", "voicing", "rendering", "checking", "review", "ready", "scheduled", "published", "failed", "rejected"] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];
export interface QualityReport { passed: boolean; checks: { name: string; passed: boolean; detail: string }[] }
export interface Video {
  id: string; channelId: string; ideaId: string | null; status: VideoStatus;
  title: string; script: Script | null; traits: Traits; playbookVersion: number;
  filePath: string | null; thumbnailPath: string | null; durationSec: number | null;
  quality: QualityReport | null; error: string | null; attempts: number;
  scheduledFor: string | null; createdAt: string; updatedAt: string;
}

/** manual_needed: this platform has no automatic route for this account; the dashboard shows a hand-off card. */
export type PostStatus = "pending" | "publishing" | "published" | "failed" | "manual_needed" | "cancelled";
export interface Post {
  id: string; videoId: string; channelId: string; platform: Platform; status: PostStatus;
  scheduledFor: string; publishedAt: string | null; externalId: string | null; url: string | null;
  error: string | null; attempts: number;
}

export interface MetricSnapshot {
  postId: string; capturedAt: string; views: number;
  likes: number | null; comments: number | null; shares: number | null;
  /** null when the platform does not report it */
  avgWatchSec: number | null; retention: number | null; followersGained: number | null;
}

export type CommentStatus = "new" | "auto_replied" | "queued" | "replied" | "ignored";
export interface Comment {
  id: string; postId: string; channelId: string; platform: Platform; externalId: string;
  author: string; text: string; status: CommentStatus; suggestedReply: string | null; reply: string | null;
  reason: string | null; createdAt: string;
}

/** What the system has learned about a channel. Append-only versions, so any change can be rolled back. */
export interface Playbook {
  channelId: string; version: number;
  /** Markdown rules the writer follows. */
  rules: string;
  /** trait name -> value -> sampling weight */
  weights: Record<string, Record<string, number>>;
  changeSummary: string; evidence: string; createdAt: string;
}

export type AccountRoute = "youtube_api" | "instagram_api" | "tiktok_api" | "buffer" | "manual";
export interface Account {
  id: string; channelId: string; platform: Platform; handle: string | null;
  route: AccountRoute; status: "not_created" | "needs_connection" | "connected" | "error";
  /** ids and non-secret settings. Tokens live in data/secrets.json (mode 0600), never here. */
  meta: Record<string, unknown>; followers: number | null; monetized: boolean; error: string | null; updatedAt: string;
}

export interface EventRow { id: number; at: string; channelId: string | null; actor: string; level: "info" | "warn" | "error"; message: string; data: unknown }

/** Things only the owner may do, e.g. closing a channel. The system files these; nothing happens until approved. */
export interface Proposal {
  id: string; channelId: string | null; kind: "close_channel" | "new_channel" | "new_format" | "other";
  title: string; rationale: string; status: "open" | "approved" | "rejected"; createdAt: string; decidedAt: string | null;
}

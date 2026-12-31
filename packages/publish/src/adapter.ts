import type { Account, AccountRoute, Comment, MetricSnapshot, Post, Video } from "@pan/core";
import type { Copy } from "./copy.ts";
import type { Env } from "./http.ts";
import type { Job } from "./secrets.ts";

export interface PublishContext {
  env: Env; account: Account; post: Post; video: Video; copy: Copy;
  job: Job;
  /** Saves progress before the next outside step. A key set to undefined is removed. */
  save(patch: Partial<Job>): void;
  /** Call before every outside step that uploads or publishes. Throws Halt when paused, cancelled or taken over. */
  checkpoint(): void;
  /** Checkpoint, then record that the next request may make the video public. */
  commit(): void;
}
export type Outcome =
  | { kind: "published"; externalId: string | null; url: string | null; note?: string }
  | { kind: "processing"; retryMs: number }
  /** Hand over to the owner. `uncertain`: it may already be live. */
  | { kind: "manual"; reason: string; uncertain?: boolean; externalId?: string; url?: string };

export type MetricRow = Omit<MetricSnapshot, "capturedAt"> & { /** when the platform measured it, if it says so */ capturedAt?: string; /** the platform now shows this video as not public */ hidden?: boolean };
export type CommentRow = Pick<Comment, "postId" | "externalId" | "author" | "text" | "createdAt">;

export interface Adapter {
  route: AccountRoute;
  /** Resumable: called again with the same job until it returns something other than "processing". */
  publish(c: PublishContext): Promise<Outcome>;
  /** Does this route understand the id saved on the post? */
  owns?(externalId: string): boolean;
  /** Finds platform ids for posts the owner made by hand. */
  resolve?(e: Env, a: Account, posts: Post[]): Promise<Map<string, string>>;
  metrics?(e: Env, a: Account, posts: Post[]): Promise<{ rows: MetricRow[]; followers?: number | null }>;
  comments?(e: Env, a: Account, posts: Post[]): Promise<CommentRow[]>;
  reply?(e: Env, a: Account, commentExternalId: string, text: string): Promise<void>;
  /** Minimum minutes between syncs, for routes with a small request allowance. */
  minMinutes?: { metrics: number; comments: number };
}
export const numberOrNull = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

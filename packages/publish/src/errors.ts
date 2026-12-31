/**
 * What went wrong decides what is safe to do next:
 *  network / transient  the request may or may not have taken effect; try again later (after checking, once a post was committed)
 *  rate                 definitely refused for now; wait until `retryAt`
 *  auth                 definitely refused; the owner has to reconnect
 *  permanent            definitely refused; repeating the same request cannot help
 */
export type ErrorKind = "network" | "transient" | "rate" | "auth" | "permanent";
export class PanError extends Error {
  constructor(readonly kind: ErrorKind, message: string, readonly retryAt: Date | null = null, readonly code: string | null = null) { super(message); }
  /** True when we know the platform did not carry out the request. */
  get refused() { return this.kind === "rate" || this.kind === "auth" || this.kind === "permanent"; }
}
/** Stops work on a post without treating it as a failure: paused, cancelled, or another runner took over. */
export class Halt extends Error { constructor(readonly why: "paused" | "lost") { super(why); } }

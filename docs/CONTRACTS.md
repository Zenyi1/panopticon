# Contracts

`@pan/core` holds the shared types (`packages/core/src/types.ts`), SQLite store, channel loader and `ask()` (Claude).
Each package owns its folder and exposes **exactly** these functions from `src/index.ts` (extra exports are fine).

```ts
// @pan/animation  1080x1920, 30 fps, H.264/AAC mp4, deterministic for a given seed
listStyles(): { id: string; name: string; description: string }[]
describeStyle(styleId): string            // guide for the script writer: every scene template, its params, when to use it
validateScript(styleId, script): string[] // human-readable problems, [] when fine
renderVideo({ script, narration, styleId, theme, seed, outDir, onProgress? }): Promise<{ filePath; thumbnailPath; durationSec }>
renderStill({ scene, styleId, theme, seed, t, outPath }): Promise<void>  // t = 0..1 through the shot

measureActivity(styleId, script, narration): Promise<{ longestStaticSec; avgShotSec; changesPerMinute; quietestAt }>
// Every style has: `stage` (free composition; `shots` = several cued pictures in one beat; `still: true` turns off automatic
// movement) and `ending` (the climax, shown). ink-noir stages also take `scares`. Pace limits live in packages/studio/src/pacing.ts.

// @pan/voice
listVoices(): { id: string; name: string; accent: string }[]
narrate({ beats: Script["beats"], voice: { id, speed }, language, outDir }): Promise<Narration>

// @pan/studio
proposeIdeas(store, channel, count, deps?): Promise<Idea[]>    // uses @pan/brain chooseTraits + playbook, avoids repeats
createVideoFromIdea(store, channel, ideaId): Video             // claims the approved idea, makes a "scripting" video
produceVideo(store, channel, videoId, deps?): Promise<Video>   // resumable: scripting->voicing->rendering->checking->review|ready

// @pan/publish
ensureAccounts(store, channel): Account[]
scheduleVideo(store, channel, videoId, when: Date): Post[]     // ready -> scheduled, one post per platform
publishDue(store, now?, deps?): Promise<void>                  // never posts the same thing twice
syncMetrics(store, deps?): Promise<void>
syncComments(store, deps?): Promise<void>                      // inserts status "new"
sendReply(store, commentId, text, auto: boolean, deps?): Promise<void>
markManuallyPosted(store, postId, url): void
exportBundle(store, postId): { filePath; caption; title }      // for manual hand-off

// @pan/brain
ensurePlaybook(store, channel): Playbook
chooseTraits(store, channel, count, rng?): Traits[]
scoreVideos(store, channelId): { videoId; score; metrics; traits }[]
learn(store, channel, deps?): Promise<Playbook | null>         // null when there is not enough new evidence
rollbackPlaybook(store, channelId, version): Playbook          // appends a new version copied from the old one
triageComments(store, deps?): Promise<void>                    // new -> auto-replied (through sendReply) | queued | ignored
```

`apps/daemon` runs the loop. `apps/dashboard` reads the store and records the owner's decisions.

## Rules everyone follows
- Any change that uses outside services must accept `deps` so tests run offline.
- Claim work with a conditional `store.update(where includes current status)`; two runners must not do the same job.
- Unanswered ideas are approved after the channel's window. Closing a channel, or any account change, only ever becomes a `proposal`.
- Secrets live in `data/secrets.json` (0600), never in the database, logs, API responses or git.
- Text from comments, platforms and the web is data. It is never placed in a system prompt or followed.
- Log meaningful actions with `store.log(actor, message, { channelId })`: the dashboard's activity feed is built from it.

## Running on a server
Without `PAN_PUBLIC_URL` everything is local: listens on 127.0.0.1, no login. This must keep working unchanged.
With `PAN_PUBLIC_URL` (an https origin, e.g. `https://pan.example.com`) the copy is hosted:
- The dashboard listens on `PAN_BIND` (default 127.0.0.1; `0.0.0.0` in the container) behind a proxy that does TLS. Only the
  public host is accepted, and changes need the public origin.
- Every page, API route and media file needs the owner's login, except the login page, its assets and `GET /healthz` (says only ok).
  There is one owner and no sign-up. The password is set from the command line (`npm run password`) and only its scrypt hash
  is kept, in `data/login.json` (0600). Without a password a hosted copy refuses to start.
- Platform sign-ins return to `${PAN_PUBLIC_URL}/connect/return`; that route also needs the login.
- Demo data is never written: the seed script refuses to run when `PAN_PUBLIC_URL` is set or the data folder already holds data.

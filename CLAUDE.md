# Panopticon
A local system that runs many animated short-video channels: ideas, scripts, voice, animation, posting, comments and learning.

Commands: `npm run typecheck`, `npm test`. Read `docs/CONTRACTS.md` before changing anything that crosses packages.
Dashboard UI uses Astryx (Meta): load the `astryx-project` skill before touching `apps/dashboard/src/web`.

## How work is split
The main session is the orchestrator. It owns `packages/core`, `docs/CONTRACTS.md`, `channels/`, `apps/daemon` and git.
It delegates to the specialists in `.claude/agents/`, each of which owns only its own folders and may use sub-agents for
independent pieces. Specialists report back a short summary, not code. If a specialist needs a contract changed, it asks.

| Agent | Owns |
|---|---|
| animation-lead | `packages/animation` |
| studio-lead | `packages/voice`, `packages/studio` |
| publishing-lead | `packages/publish` |
| growth-lead | `packages/brain` |
| dashboard-lead | `apps/dashboard` |

## Conventions
- TypeScript run directly with tsx; ESM; import with `.ts` extensions; `node:sqlite`, `node:test`.
- Keep running costs at zero by default: local voice, local rendering, Claude through the owner's plan.
- New channel = new file in `channels/`. New look = new style in `packages/animation/src/styles/`.
- Never automate platform sign-up, or get around captchas, posting limits or platform approval.

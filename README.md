# Panopticon

Runs many animated short-video channels from your laptop. It thinks of ideas, writes scripts, voices and animates them,
posts to YouTube Shorts, TikTok and Instagram Reels, answers simple comments and learns what works. You get a dashboard.

## Set up (once)

You need [Node.js](https://nodejs.org) 22.13 or newer, `ffmpeg`, and Claude Code installed and signed in (`claude`).

```bash
npm install
```
```bash
npm run setup
```

Setup downloads the free voice model (about 450 MB) and builds the dashboard. Python is needed for the voice; setup tells you if it is missing.

## Run

```bash
npm start
```

Open http://127.0.0.1:4400. A new install is **paused**. Connect accounts first ([docs/ACCOUNTS.md](docs/ACCOUNTS.md)), then press Resume.
The laptop has to be awake with this running. A post missed by under 3 hours still goes out; later ones move to the next free slot.

## What it does without you

| It decides alone | It waits for you |
|---|---|
| Approves ideas you have not answered (12 h by default) | Creating, connecting or closing accounts and channels |
| Topics, hooks, pacing, playbook rules | New channels and new formats |
| Posting at the channel's time slots | Videos that failed a check twice |
| Simple comment replies | Sensitive comments |

## Add a channel

Copy a file in `channels/`, change the id to match the file name, and edit the brief, voice, style, formats and time slots.
Set `autonomy.reviewFinishedVideo: true` to watch every video before it is scheduled.

## Costs

Voice, animation, music and hosting are local and free. Writing uses your Claude plan and counts toward its limits.
Buffer's free plan covers three TikTok accounts.

## For developers

`npm run typecheck` and `npm test`. Architecture: [docs/CONTRACTS.md](docs/CONTRACTS.md). Who owns what: [CLAUDE.md](CLAUDE.md).

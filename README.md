# YT Studio

A single-owner studio for faceless YouTube Shorts: topic in, finished video out, with a human gate before anything is built or published. It runs on your own machine: Next.js 16 (web app), a Postgres/Redis-backed worker, and locked-down Docker containers.

**Status:** there is no video engine right now. The old engines are removed and one new engine is being written. The queue, spend limits, voice, checks and publishing stay. Personal, local use only: there is no server deployment.

## Install

The studio runs in Docker on **macOS, Linux and Windows**. Pick your system, do the prerequisites once, then the steps. Everything lives on your own computer; nothing is deployed.

| | macOS | Linux | Windows 10/11 |
|---|---|---|---|
| Status | used daily | same containers; data folder owned by you | **not yet tried on a real PC** |
| Docker | OrbStack (recommended) or Docker Desktop | Docker Engine with the Compose v2 plugin | Docker Desktop, WSL2 backend, **Linux containers** |
| Faster film drawing (optional) | `npm run helper:install` | service file in `helper/linux`, untested | `npm run helper:install:windows`, experimental |

### 1. Prerequisites (once)

**macOS**
1. Install [OrbStack](https://orbstack.dev) (or Docker Desktop) and start it.
2. Install Node 22 and Git: `brew install node@22 git`.

**Linux**
1. Install Docker Engine and the Compose plugin from the [Docker docs](https://docs.docker.com/engine/install/). Check `docker compose version` prints v2.
2. Let your user run Docker without sudo: `sudo usermod -aG docker $USER`, then log out and in again.
3. Install Node 22 (for example with [nvm](https://github.com/nvm-sh/nvm): `nvm install 22`) and Git.

**Windows**
1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/), choose the WSL2 backend, start it, and make sure it is in **Linux containers** mode (right-click the whale icon: it should offer "Switch to Windows containers", which means Linux mode is on).
2. Install Node 22 (from [nodejs.org](https://nodejs.org); check `node -v` says v22) and [Git for Windows](https://git-scm.com/download/win).
3. Open **PowerShell**. Use a plain folder such as `C:\Users\you\yt-studio`: no comma or double quote in the path, and not a network drive.

### 2. Get the code and start

```
git clone https://github.com/Deepak0844/youtube-agent.git
cd youtube-agent
npm install
npm run compose:up
```

The first run builds the images (several minutes), writes `.env` with fresh passwords, and prints a one-time owner setup link (`docker compose logs init` shows it again). Open it and create the owner account, then follow **First run, step by step** under [Run everything in Docker](#run-everything-in-docker).

**What is different on each system**
- **macOS:** nothing extra.
- **Linux:** the data folder `./data` belongs to your user and the app runs as that user. A service on your machine (VoiceStudio, Ollama) is reached as `host.docker.internal:<port>` as on Mac.
- **Windows:**
  - Videos and uploads are in `.\data`.
  - The render service starts render containers with the Linux Docker tool, which cannot take `C:\...` paths. On the first run `compose:up` tries four spellings of your data folder on your own computer and writes the one that works to `.env` as `RENDER_MOUNT_ROOT`. If none works it stops and prints what it tried: please report those lines. To detect again (for example after moving the folder), delete the `RENDER_MOUNT_ROOT` line from `.env`.
  - Windows ignores the private-file setting `compose:up` puts on `.env`, which holds your passwords and the vault key. Keep the folder to yourself.
  - `.gitattributes` keeps Linux line endings so the scripts that run inside containers work after a Windows checkout. Keep it.

### 3. Day to day

- Stop: `docker compose down`. Start again: `npm run compose:up` (no new secrets; your login, videos and settings stay).
- Update: `git pull`, then `npm run compose:up` (rebuilds the images and adds any new setting to `.env`).
- Another port: set `WEB_PORT` and `APP_URL` in `.env`.
- **Never** run `docker compose down -v`: it deletes the database and your Claude login.

### 4. Optional: faster film drawing

Films are drawn inside a container on the processor. A small background helper on your computer can use the graphics chip instead. Run `npm run compose:up` first, then: macOS `npm run helper:install` (remove: `npm run helper:uninstall`); Windows `npm run helper:install:windows` (remove: `npm run helper:uninstall:windows`; needs ffmpeg 7 or newer on `PATH`; experimental). Linux: copy `helper/linux/ytstudio-render.service` as described in its first lines (untested).

### Troubleshooting

| What you see | What to do |
|---|---|
| "Docker is not running" | Start Docker (OrbStack or Docker Desktop) and run `npm run compose:up` again. |
| "Docker Desktop is in Windows-container mode" | Switch to Linux containers, run it again. |
| "Docker could not mount the data folder ... in any known form" (Windows) | Report the lines it printed. Try a shorter folder path on `C:` without spaces or brackets. |
| Linux: `permission denied` on the Docker socket | Add your user to the `docker` group and log in again (step 1). |
| The web page does not load | `docker compose ps`: is `web` up? `docker compose logs web worker render-runner`. |

## Native setup (developers, Mac and Linux)

For working on the code, without app containers. If you only want to use the studio, use [Install](#install) above instead; native setup is not supported on Windows.

### Requirements

- Node 22, npm, Docker (OrbStack on macOS), ffmpeg and ffprobe on `PATH`.
- Postgres 17 and Redis 7 (containers are fine), and SearXNG for the Draft web search (`infra/searxng`).
- A voice server for narration, for example VoiceStudio on `127.0.0.1` (no key needed on the same machine) or an ElevenLabs key.
- A model key: the Gemini free tier works for text. Anthropic Pro users can instead route text stages to the local Claude Code program (Settings, Models, AI source; log in with a claude.ai subscription, not an API key).

### Steps

```bash
npm install
cp .env.example .env.local          # then fill in the values; never commit .env.local
npm run vault:init                  # creates the vault master key (back it up)
npm run db:bootstrap                # once per database, see "Database roles" below
npm run db:migrate
npm run owner:create                # prints a one-time setup link for the owner account
npm run image:render                # builds the render container (thumbnails) once
npm run dev:all                     # web app (http://127.0.0.1:3000) and worker together
```

Start Redis and SearXNG before `dev:all`, and your voice server before the first narration. `npm run check:phase4 -- --preflight` prints what is missing.

### First-time setup in the browser

1. **Settings, Keys:** save the model key (and any voice or stock keys).
2. **Settings, Models:** add a model with its price card.
3. **Settings, Providers:** set the voice server address (for example `http://127.0.0.1:3900`; on the same machine no key is needed) and pick the default narration voice under "Who is used for what".
4. **Settings, System, Local services:** list local voice or model servers as `host:port`. The app's own services (SearXNG, Redis, Postgres) must never be listed.
5. **New** (`/videos/new`) says "No video engine yet" until the new engine lands.

## Run everything in Docker

One command starts the whole studio on a Mac, Linux or Windows computer with Docker (Compose v2). Windows needs Docker Desktop in Linux-container mode: see [Install](#install); it has **not yet been tried on a real Windows PC**. Node 22 is needed only to run the wrapper; the studio itself runs in containers. Use `npm run compose:up`, not a bare `docker compose up`: the wrapper also writes `.env`, builds the render image and runs the first-run setup.

```
npm install
npm run compose:up
```

```
 browser ──► 127.0.0.1:3000
┌──────────────────────── docker compose ────────────────────────┐
│ init      one-time setup: database roles, migrations,          │
│           sound library, owner setup link                      │
│ web       the app (no Docker access)                           │
│ worker    makes the videos; Claude Code inside (no Docker)     │
│ render-runner  the only one with the Docker socket; private    │
│           network with the worker, no secrets                  │
│ postgres · redis · searxng   (not reachable from outside)      │
└──────┬─────────────────────────────────────────────────────────┘
       │ Docker socket (render-runner only)
       ▼
 render container per thumbnail: no network, read-only, deleted after
```

**First run, step by step**
1. `npm run compose:up` prints a one-time setup link (`docker compose logs init` shows it again). Open it and create the owner account.
2. **Settings → Models → Connect Claude:** open the sign-in link, sign in with your claude.ai subscription, paste the code. No terminal needed. It then says "Claude is connected".
3. **Settings → Models → AI source:** choose "Claude Code (this machine)", tick the box, press Switch. Without this, Draft stops with "No model is chosen". (Or add an API key on the Keys page instead.)
4. **Voice, if VoiceStudio or Ollama runs on this same machine** (outside Docker): in Settings → Providers use `http://host.docker.internal:<port>` (for example `http://host.docker.internal:3900`), and in Settings → System → Local services add `host.docker.internal:<port>` (no `http://`). Inside a container, `127.0.0.1` means the container itself, not your machine.
5. Settings → System shows Docker and the render image as "checked by the worker".

**Day to day**
- Stop with `docker compose down`; start again with `npm run compose:up`. No new secrets; your Claude login, videos and settings stay. Data lives in `./data` and the `pgdata` and `claude-home` volumes.
- Backups run as before (a read-only database role is created for them).
- Web listens on `127.0.0.1` only. To use another port, set `WEB_PORT` and `APP_URL` in `.env`.
- `.env` holds your database passwords and the vault key (mode 600). Keep it private; database passwords may only use letters, digits and `- _ . ~`.
- After pulling new code, or editing `remotion/kit`, run `npm run compose:up` again: it rebuilds the images and adds any new setting to `.env` (for example the render service's token), leaving your existing values alone.

**One trade-off to know:** starting the render containers needs the machine's Docker socket, and a socket is a root-level handle on the machine. Only one small container has it: the `render-runner` service. It accepts a short description of a render job (never docker commands), checks it, and starts the locked-down render container itself; it holds no passwords, keys or logins and sits on a private network that only the worker shares. The worker and the web app have no Docker access at all. Details: `docs/adr/0017-render-service.md`.

The native way (`npm run dev:all` below) still works and is unchanged.

## Environment variables

Put them in `.env.local` (git-ignored; copy `.env.example`, which lists the same keys). Provider API keys do not go here; save them in the app under Settings, Keys. Values below are local-dev examples: replace every `CHANGE_ME`.

| Variable | Example value | Required | Meaning |
|---|---|---|---|
| `BOOTSTRAP_DATABASE_URL` | `postgres://postgres:CHANGE_ME@127.0.0.1:55432/ytstudio` | setup only | Superuser URL of the empty database. Used only by `npm run db:bootstrap`. |
| `YTSTUDIO_OWNER_PASSWORD` | `CHANGE_ME` | setup only | Password `db:bootstrap` gives the owner role `ytstudio_owner`. |
| `YTSTUDIO_APP_PASSWORD` | `CHANGE_ME` | setup only | Password `db:bootstrap` gives the app role `ytstudio_app`. |
| `MIGRATE_DATABASE_URL` | `postgres://ytstudio_owner:CHANGE_ME@127.0.0.1:55432/ytstudio` | yes | Owner role. Used only by `db:migrate`, `owner:create`, `owner:reset` and `auth:purge`. Never give it to the web app or worker. |
| `DATABASE_URL` | `postgres://ytstudio_app:CHANGE_ME@127.0.0.1:55432/ytstudio` | yes | Least-privilege app role used by the web app and worker. It cannot change the schema or update/delete `audit_log`. |
| `APP_URL` | `http://localhost:3000` (default) | no | Base URL printed in the one-time setup link by `owner:create` / `owner:reset`. |
| `VAULT_MASTER_KEY` | written by `npm run vault:init` | yes | Encrypts saved provider keys. Never type it by hand; back it up (losing it makes saved keys unrecoverable). |
| `VAULT_MASTER_KEY_PREVIOUS` | old key | rotation only | The old key while rotating; then run `npm run vault:rotate`. |
| `REDIS_URL` | `redis://127.0.0.1:6379` | yes | Redis for the job queue. |
| `SEARXNG_URL` | `http://127.0.0.1:8080` | for Draft | SearXNG address for the Draft web search. |
| `STORAGE_ROOT` | `.data` (default) | no | Folder for videos, audio and uploads. |
| `BACKUP_DB_CONTAINER` | `ytstudio-dev-pg` (default) | no | Postgres Docker container used by `backup:list` / `backup:restore`. |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1,[::1]` (default) | no | Host names the app answers to (exact match, port and trailing dot ignored); others get 400. Setting it replaces the default list. |
| `TRUST_PROXY` | unset (default) | no | Set to `1` only behind a reverse proxy you run. Then the client address is the RIGHTMOST `x-forwarded-for` entry and `x-forwarded-proto` decides the `Secure` cookie flag. |
| `AUTH_MAX_IN_FLIGHT` | `3` (default) | no | Most login attempts handled at once; more get 503 with `Retry-After`. |
| `AUTH_MAX_PER_IP` | `1` (default) | no | Most login attempts at once from one address. |
| `ENGINE_DRY_RUN` | `1` | no | Fake providers: no network, no real spend (used with `npm run dry-run`). |

With `TRUST_PROXY` unset, Next.js gives the app no trustworthy client address, so all clients share one lockout bucket. That is fine on localhost. If it is ever exposed beyond localhost, it needs a reverse proxy with `TRUST_PROXY=1`, rate limiting at the proxy, and a reserved admission slot for known-good addresses so a flood cannot lock the owner out.

## AI providers supported

Keys are saved in the app (Settings, Keys) and encrypted in the vault. They are never read from `.env`.

| Area | Providers |
|---|---|
| Text models (draft, scene build) | Anthropic, OpenAI, Google Gemini, DeepSeek, OpenRouter, Groq, Mistral, xAI, Moonshot, Qwen (DashScope), Together, SiliconFlow, any OpenAI-compatible server (custom base URL). Local, no key: Ollama, LM Studio, Claude Code (`claude -p`, uses your claude.ai login) |
| Voice / narration | VoiceStudio (local), ElevenLabs, Microsoft Edge TTS, Azure Speech, Google Cloud TTS, OpenAI-compatible TTS, custom local HTTP voice server |
| Sound effects | ElevenLabs |
| Stock pictures and clips | Pexels, Pixabay (pictures and videos), Coverr, Wikimedia Commons, your own uploads |
| AI video clips (Phase 8) | Google Veo (via Vertex AI), Kling, Seedance |
| AI images (code exists, not used: free visuals only) | fal, Gemini, OpenAI |
| Web search for Draft | SearXNG (self-hosted, `infra/searxng`) |
| Publishing | YouTube Data API (OAuth) |
| Notifications | Desktop notification, webhook |

Every provider also has a fake version used by tests and `ENGINE_DRY_RUN=1`.

## What a video will go through

The new engine's steps are not built yet. Around it, these stay: narration (VoiceStudio, ElevenLabs and others), ffmpeg quality checks, your approval gates, the thumbnail, titles and description, and the YouTube upload.

Money is never spent twice: a paid call that may have been charged and nobody can tell is parked as a decision for you. Free-tier model limits are paced automatically.

## Limits worth knowing

- The Gemini free tier allows only a few requests a minute; calls to one model are spaced by `llm.call_gap_ms` (default 6 s).
- A finished render, voice, sfx or check step can be re-run from the video page ("Re-run this step"). Draft, Build and TTS cannot be forced, because they may cost money.
- Video files and uploads live under `.data/` (git-ignored).

## Commands

| Command | Purpose |
|---|---|
| `npm install` | Install dependencies. |
| `npm run dev:all` | Run the web app (http://127.0.0.1:3000) and worker together. Ctrl+C stops both. |
| `npm run dev` | Run only the web app in dev mode. |
| `npm run build` | Production build of the web app. |
| `npm start` | Run the production build on 127.0.0.1 (run `npm run worker` alongside it). |
| `npm run db:bootstrap` | Create the two database roles (once per database). |
| `npm run db:migrate` | Apply new database migrations (uses `MIGRATE_DATABASE_URL`). |
| `npm run owner:create` / `owner:reset` | Create the owner account / reset its sign-in; prints a one-time link. |
| `npm run vault:init` / `vault:check` / `vault:rotate` | Create, check or rotate the vault master key. |
| `npm run backup:list` / `backup:restore` | List or restore database backups. |
| `npm run auth:purge` | Delete old sessions, login attempts and audit rows (run daily). |
| `npm run helper:install` / `helper:uninstall` | macOS only: add or remove the render helper, a background service that draws films with the graphics chip (run `npm run compose:up` first). |
| `npm run helper:install:windows` / `helper:uninstall:windows` | Windows only, experimental: the same render helper as a start-at-sign-in task. |
| `npm run image:render` | Build the sandboxed render container (once, and after render changes). |
| `npm run check` | Check that the required tools (ffmpeg, Docker, ...) are installed. |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript checks. |
| `npm test` | Unit tests (Vitest). |
| `npm run test:integration` | Integration tests (need the dev database and Redis). |
| `npm run test:e2e` / `test:api` / `test:ui` | Playwright tests (all / API only / desktop and phone UI). |
| `npm run design:check` | Automated design and layout check of the UI. |

### Engine commands

After migrating the local database and configuring `.env.local`:

| Command | Purpose |
|---|---|
| `npm run dev:all` | Run the Next app and background worker together. |
| `npm run worker` | Run only the Postgres/Redis-backed worker. |
| `ENGINE_DRY_RUN=1 npm run dry-run -- "a topic"` | Run one fake-provider video until its next owner gate; no network, real key or real spend. Add `--auto-approve` only on a throwaway database. |
| `npm run eval:llm -- --model <catalog-id> --mode agent --topics 10 --max-usd 2` | Print the hosted-model evaluation plan and cost ceiling without spending. Add `--yes` only after approving the capped real spend. |
| `npm run smoke:providers -- --providers elevenlabs,pixabay --cap 0.50 --lang en,hi,ta` | Owner-run live check of the voice, sound and stock providers on a local database. Prints every quote and asks y/N; `--dry-plan` calls nothing, `--yes-spend` is needed without a terminal, hard cap 2 USD. Saves raw responses (keys stripped) under `.data/smoke/`. |
| `npm run check:phase3` | Owner-run listening sheet: prints the produced audio files, captions with their flags and the mix to check by ear, from the local database and storage. No network, no paid call. |
| `npm run check:phase4` | Owner-run Phase 4 exit helper: `-- --preflight` (default) readiness checklist, `-- --plan [--lang hi]` what a real run would do and cost, `-- --check <videoId>` read-only report on a finished run. Local checks only, no spend, starts no video. |

### Render image (needs `npm run image:render` once, Docker/OrbStack running)

The thumbnail card is drawn in the render image from `remotion/kit`. After editing it, run `npm run image:render` again.

## Database

### Database roles (run once per database)

1. Start Postgres (OrbStack/compose) and create an empty database; keep a superuser URL for it.
2. `BOOTSTRAP_DATABASE_URL=<superuser url> YTSTUDIO_OWNER_PASSWORD=... YTSTUDIO_APP_PASSWORD=... npm run db:bootstrap`.
3. `MIGRATE_DATABASE_URL=<ytstudio_owner url> npm run db:migrate`, then run the app with `DATABASE_URL=<ytstudio_app url>`.

What the bootstrap changes (idempotent, but each run does ALL of this again): it creates/updates both roles and **rotates both passwords**, makes `ytstudio_owner` the owner of the database and of schema `public`, and **revokes all PUBLIC rights** on the database and the schema. It aborts, naming them, if schema `public` already holds tables, sequences or views owned by any other role (re-own them to `ytstudio_owner` or recreate the database), because migration 0004's default grants would otherwise silently not apply.

Password handling: the passwords are sent as parameters and the bootstrap transaction turns off statement and parameter logging, so a failure should not put them in the server log. Limits: a server with `pg_stat_statements`, `auto_explain` or a log-shipping proxy in front can still capture the `CREATE ROLE ... PASSWORD` statement; rotate the passwords afterwards if you cannot rule that out.

New tables created by later migrations get full SELECT/INSERT/UPDATE/DELETE for the app role automatically. Any ledger-like table (audit, history, money) needs an explicit `revoke update, delete, truncate ... from ytstudio_app` in its migration; `audit_log` and `schema_migrations` already have it. `spend_intents` and `upload_log` have full DML on purpose.

### Scheduled retention (owner side)

The app role cannot delete `audit_log`, so the 90-day audit retention is a **scheduled owner-side job**: `npm run auth:purge` (deletes dead sessions, login attempts older than 30 days and audit rows older than 90 days). It needs only `MIGRATE_DATABASE_URL`. Run it daily: either load `infra/com.ytstudio.auth-purge.plist` with launchd (03:15 daily), or cron, e.g. `15 3 * * * cd /path/to/youtube-agent && MIGRATE_DATABASE_URL=... npm run auth:purge`. The web app also purges sessions and attempts (not audit) at most hourly after a successful login, using only its own app role.

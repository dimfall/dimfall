# Running and testing locally

For a developer machine (Windows, macOS or Linux). Everything below has been run on Windows;
CI on Linux is the authority ([ADR 0015](adr/0015-branching-and-ci.md)).

## 1. Once

You need **Node 24** and **git**. pnpm is the package manager; use either way:

```bash
corepack enable          # then plain `pnpm` works (may need an administrator shell on Windows)
# or, without corepack, put this in front of every command below:
npx -y pnpm@12.11.2 <command>
```

Install and check that everything is green:

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test
```

### Your TMDB key (optional until you want real titles)

Search, Discover and title pages need TMDB. Tests never call TMDB.

1. Copy `.env.example` to `.env` in the project folder (`.env` is ignored by git).
2. Put this in it. `TMDB_API_KEY` takes the **API Read Access Token** (the long code that starts with
   `eyJ`); the short v3 API key works too. No quotes, no spaces around `=`.

```
DATA_DIR=./data
PORT=8080
TMDB_API_KEY=eyJ...your-token...
```

`DATA_DIR` matters: without it the server uses `/data`, which on Windows means `C:\data`.

## 2. Run the app

Two terminals:

```bash
# terminal 1: the server (API, database, jobs). Reads .env.
pnpm dev:server

# terminal 2: the web app with live reload; it forwards /api to the server on port 8080
pnpm --filter @dimfall/web dev
```

Open **http://localhost:5173**.

**First start of a fresh data folder:** the server log prints a line like
`Setup code: K7QM-2XRA-9PTD`. The browser sends you to the setup wizard; enter the code, create the
admin account, and you are signed in. A restart before you finish prints a *new* code; the newest
line is the valid one.

**Start over:** stop the server and delete the `data` folder.

### The built version (what a release is)

```bash
pnpm release:build                                  # web app + one bundled server.mjs + migrations
node --env-file=.env release/dimfall/server.mjs     # one process serves the app and the API
```

Open http://localhost:8080 (no second terminal). `release/` also holds what a release attaches
([engineering §9](engineering.md#9-releases)): `dimfall.tar.gz`, the tarball the Proxmox
installer downloads (the Docker image copies the same `release/dimfall/`), the same file as
`dimfall-0.0.0.tar.gz`, the installer and `SHA256SUMS`.

## 3. Try the API by hand

Everything the screens do goes through the API, which you can also call by hand. With the server
running, in a shell (Git Bash on Windows):

```bash
# Sign in; the token is in the "set-auth-token" response header.
TOKEN=$(curl -si -X POST localhost:8080/api/auth/sign-in/username \
  -H 'content-type: application/json' \
  -d '{"username":"YOURNAME","password":"YOURPASSWORD"}' \
  | grep -i '^set-auth-token' | cut -d' ' -f2 | tr -d '\r')

auth="authorization: Bearer $TOKEN"

curl -s "localhost:8080/api/v1/search?q=lantern"           -H "$auth"   # needs the TMDB key
curl -s "localhost:8080/api/v1/discover?list=popular&kind=tv" -H "$auth"
curl -s  localhost:8080/api/v1/titles/tv:1399              -H "$auth"   # a series page with episodes
curl -s  localhost:8080/api/v1/library/titles              -H "$auth"   # my titles
curl -s  localhost:8080/api/v1/up-next                     -H "$auth"
curl -s  localhost:8080/api/v1/openapi.json                              # the whole API, no sign-in
```

**Mark an episode** (event IDs are UUIDv7 made by the client; this makes one in Node, and takes a
real episode ID from the title page response):

```bash
ID=$(node -e "import('./packages/core/src/tracking/uuid.ts').then(m=>console.log(m.uuidv7()))")
curl -s -X POST localhost:8080/api/v1/events -H "$auth" -H 'content-type: application/json' \
  -d "{\"events\":[{\"id\":\"$ID\",\"titleKey\":\"tv:1399\",\"episodeId\":63056,
       \"watchedAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"precision\":\"exact\"}]}"
curl -s localhost:8080/api/v1/up-next -H "$auth"                       # the next episode shows up
curl -s -X DELETE localhost:8080/api/v1/events -H "$auth" -H 'content-type: application/json' \
  -d "{\"ids\":[\"$ID\"]}"                                              # remove (undo of the mark)
curl -s -X POST localhost:8080/api/v1/events/restore -H "$auth" -H 'content-type: application/json'   -d "{\"ids\":[\"$ID\"]}"                                              # bring it back
```

Recompute all derived data from the events: `node apps/server/src/index.ts rebuild-derived`

With the server stopped, list the backups with `DATA_DIR=./data node apps/server/src/index.ts restore`
and put one back with `… restore latest` or `… restore <name>` (engineering §2).

## 4. Tests

| Command | What it checks | Needs |
| --- | --- | --- |
| `pnpm test` | All unit and integration tests (core rules, server routes, the wizard component, the release rules in `scripts/`) | nothing; TMDB is faked |
| `pnpm --filter @dimfall/server test` | Only the server (add `exec vitest run test/tracking.test.ts` for one file) | nothing |
| `pnpm lint` / `pnpm typecheck` | Style (Biome) and types | nothing |
| `pnpm arch` | The architecture rules: web only talks to `api-client`, no native modules, no cycles | nothing |
| `pnpm check:api` / `pnpm check:tokens` | The generated API client and the design tokens are up to date (run `pnpm gen:api` / `pnpm gen:tokens` to refresh them) | git |
| `pnpm build` | Web build and the 200 kB initial-JS budget | nothing |
| `pnpm e2e` | Builds the release, starts it on a fresh folder next to a fake TMDB (`scripts/fake-tmdb.mjs`, no key needed) and walks the whole of phase 1 in a real browser: wizard, sign-in, search, marking in every way, undo, offline marking, the library, share to add, the manifest; axe on the main screens | Chrome installed (CI installs Chromium) |

Before you push, the one-liner CI also runs:

```bash
pnpm lint && pnpm typecheck && pnpm arch && pnpm check:api && pnpm check:tokens && pnpm test && pnpm build
```

## 5. When something is off

| Symptom | Cause and fix |
| --- | --- |
| `Invalid configuration: MODE ...` | A wrong value in `.env`; the message names the variable |
| Server wrote to `C:\data` | `DATA_DIR` is missing in `.env` |
| Search answers `503 tmdb_key_unusable` | No TMDB key, or TMDB refused it: check `TMDB_API_KEY` in `.env`, restart the server |
| Search answers `502 metadata_unavailable` | TMDB could not be reached; titles already opened still load from the cache |
| The wizard asks for a code you lost | Restart the server: a new code is printed. If setup is already done there is no wizard; use sign-in |
| Forgot the admin password | Run `node apps/server/src/index.ts reset-admin` with the same `DATA_DIR`: it prints a one-time reset link ([engineering §3](engineering.md#3-account-recovery)) |
| `pnpm` is not found | Use `npx -y pnpm@12.11.2 ...` or run `corepack enable` |
| Port 8080 or 5173 is taken | Change `PORT` in `.env`; for the web dev server pass `--port` and update the proxy in `apps/web/vite.config.ts` |
| A test leaves `EPERM` on Windows | A temp folder still locked by a SQLite file; harmless, the OS cleans it |

Where things live: server code in `apps/server/src`, the web app in `apps/web/src`, shared rules in
`packages/core`, the generated client in `packages/api-client`. [`CONTRIBUTING.md`](../CONTRIBUTING.md)
has the command table and the rules that are easy to break.

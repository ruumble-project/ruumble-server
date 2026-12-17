# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Ruumble is an alternative web UI for Mumble that shows a server's channels as an office building. Voice stays in the regular Mumble client; Mumble itself is never modified or forked (ADR-0009).

## Commands

pnpm workspace (`protocol`, `bridge`, `web`), Node 22, pnpm via `corepack enable`.

```sh
pnpm install
pnpm lint && pnpm test && pnpm build        # all packages (what CI runs)
pnpm -F @ruumble/web e2e                     # Playwright against the mock (builds + previews on :4173)
pnpm -F @ruumble/web dev                     # http://localhost:5173, mock adapter by default
pnpm -F @ruumble/web build:demo              # static demo against the mock (web/dist-demo), not deployed anywhere
pnpm -F @ruumble/bridge dev                  # service with --watch (needs a foundation node: FOUNDATION_SOCKET, see bridge/src/main.ts header)
pnpm -F @ruumble/protocol gen:schema         # regenerate protocol/schema/protocol.schema.json after changing protocol/src/index.ts
```

Single tests:

```sh
pnpm -F @ruumble/web exec vitest run test/building.test.ts
pnpm -F @ruumble/bridge exec vitest run test/board.test.ts -t "some name"
pnpm -F @ruumble/web exec playwright test e2e/board.spec.ts
```

Plugin (C++17, CMake ≥ 3.20, needs `libssl-dev`; deps fetched on first configure):

```sh
cmake -S plugin -B plugin/build -DCMAKE_BUILD_TYPE=Release
cmake --build plugin/build -j
plugin/build/ruumble_tests                   # doctest; supports -tc="name" for a single case
# Windows plugin, cross build (needs g++-mingw-w64-x86-64-posix, tests under wine), ADR-0013:
cmake -S plugin -B plugin/build-win -DCMAKE_TOOLCHAIN_FILE=cmake/mingw-w64.cmake -DCMAKE_BUILD_TYPE=Release
cmake --build plugin/build-win -j && wine plugin/build-win/ruumble_tests.exe
```

Local stack with real Mumble + live tests: see `docs/development.md` (`deploy/local/`, `tools/live-test/`, `playwright.live.config.ts`).

Gotchas:
- `bridge/src/gen/` is generated from `bridge/proto/` and committed; after the site office syncs new protos, run `pnpm -F @ruumble/bridge gen` (needs `buf`).
- `protocol` build is `gen-schema.ts --check`: it fails if the committed JSON Schema is stale.
- `web` lint is `svelte-check --fail-on-warnings`; unit tests run with coverage thresholds of 95% on `src/lib/model/**`, `src/lib/board/model.ts`, `src/lib/board/links.ts`, `src/lib/board/render.ts`, `src/lib/care/model.ts`, `src/lib/chat/model.ts`, `src/lib/tube/model.ts`, `src/lib/taskboard/model.ts`, `src/lib/i18n/**`.
- Files under `third_party/mumble/` are never edited by hand; CI verifies their checksums. Update only via `tools/update-mumble-interfaces.sh <tag>`.

## Architecture

```
Browser ──http(s)/ws──▶ bridge (service) ──ConnectRPC, Unix socket──▶ foundation node
                           ▲
                           │ WebSocket (outbound from plugin)
                        plugin ──plugin API──▶ Mumble client
```

Each source provides what the other can't (ADR-0001, `docs/mumble-interfaces.md`):
- **Foundation** (branch `foundation-api`, site office ADR-0031 and ADR-0038): the bridge opens one `Watch` on its node's API socket (`FOUNDATION_SOCKET`) and gets a snapshot after every change: channel tree, everyone on every node, mute state, listeners and each session's permissions (`canEnter`, `canListen`, Write per channel, `care` via Write on the root). `bridge/src/foundation.ts` turns it into the hub's `ServerState`; `bridge/proto/` are copies of the site office's `spec/protocol/`, `bridge/src/gen/` is generated from them (`pnpm -F @ruumble/bridge gen`, needs `buf`). Ice and the poller are gone on this branch; the stores move into the foundation area by area.
- **Plugin**: the user's identity (session + cert hash), talking events, and it *executes* commands (join/mute/deaf) in the user's own client. It only opens an outbound WebSocket; it discovers the service URL from the root channel description (ADR-0010). `plugin/src/core.*` etc. form `ruumble_core` with no Mumble dependency (unit-tested); `plugin.cpp`/`net.cpp` are the Mumble/IXWebSocket glue. Platform-specific code (config path, opening the browser, language) is only in `config.cpp` under `#ifdef _WIN32`; Windows uses Mbed TLS instead of OpenSSL, and the Docker image's bundle carries both `libruumble.so` and `ruumble.dll` (ADR-0013).
- **bridge** (`bridge/src/`, Fastify): `hub.ts` is the center — connects plugin and UI WebSockets, pairing (`pairing.ts`: one-time link ADR-0004, 6-digit code via `requestPairing` and `/api/pair/*` ADR-0012), forwards commands from a UI to the plugin of the same paired user, builds per-viewer snapshots (`self` and `canEnter` depend on the viewer; `self` is null without a connected paired plugin). Talking events go only to that user's own UIs and are never stored or shared (ADR-0005). `board/` is the per-room board, REST under `/api/board` (ADR-0011): kept by the foundation (`board/board.ts`: the `Board` interface and `FoundationBoard` over its BoardService, BlobService and MaintenanceService, which check who acts; uploads are hashed here, their type and image size read from the first bytes, then stored in the foundation); `board/events.ts` turns the foundation's board events into reloads and Mumble-log notices via the plugin's `notify`; the tests run the routes against the former SQLite storage in `test/support/` (`StoreBoard`); `board/care.ts` is care of the stored data under `/api/care` (the plants, Mumble Write permission, snapshot `care`, ADR-0014; it reads the foundation's board stats through `CareView`; export ZIP via `board/export.ts`/`zip.ts`); `keys.ts` is the key cabinet under `/api/keys` (paired browsers, ADR-0015; the keys are kept by the foundation's `PairingService` by the SHA-256 of the token and come with every snapshot, `pairing.ts` reads them there and keeps only links and codes in memory; the former `tokens.json` is imported once at start); `maintenance.ts` is the building maintenance under `/api/maintenance` (the foundation's MaintenanceService, ADR-0016); `status.ts` is the own status under `/api/status` (kept by the foundation's `StatusService` by cert hash; the foundation's snapshot carries everyone's current status, the hub attaches it to the users while their plugin is connected, ADR-0018); `nudge.ts` is the nudge under `/api/nudge` (a deafened person in the own channel gets a Mumble-log line and an event to their own UIs, ADR-0020); `chat.ts` is the direct chat under `/api/chat` ("A quiet word" in the UI, formerly "tube mail"; private messages addressed by the snapshot's `person` id, passed to both people's UIs and the recipient's Mumble log, never stored; the browser keeps them in `localStorage` for 24 h after the last message via `web/src/lib/chat/`, ADR-0021); `tube.ts` is the tube mail under `/api/parcels` (files passed through from the sender's tab to each recipient's download piece by piece, never stored; `parcels-held`/`parcel-pull` on `/ws/ui` tie a parcel to the tab holding its file; bandwidth via `Throttle` and the maintenance setting `tubeMailMbit`; the web side is `web/src/lib/tube/`; flow and security in `docs/tube-mail.md`, ADR-0022); `equipment.ts` is the room equipment under `/api/equipment` (kept by the foundation's `EquipmentService`, which checks Write for the person's session; the foundation's snapshot carries it; the former `equipment.json` is imported once at start; binders and task board per channel, snapshot `equipment`, ADR-0033); `taskboard/` is the task board under `/api/taskboard` (kept by the foundation's `TaskBoardService`, which holds the rules and checks room, Enter and Write; `tasks.ts` reads the requests from the foundation's snapshot and sends the commands, `announce.ts` passes the foundation's task events to everyone who may enter via `hub.toUisMayEnter` and writes the Mumble-log lines from `taskboard/notify.ts`; the web UI keeps the rules as `applyTaskAction` in `protocol/src/taskboard.ts` for its buttons; per-viewer snapshot `taskboards`; the former `taskboard.json` is imported once at start; the web side is `web/src/lib/taskboard/`, ADR-0033); `origin.ts` turns away foreign origins and browsers posing as the plugin (ADR-0017). Every REST module checks access through `access.ts`: `Gate` (paired viewer, Mumble Write per channel from the foundation's latest snapshot), `RateLimiter`, and `fail()` with the status table `API_ERROR_STATUS` from protocol; new routes use these instead of their own helpers. All config is env vars, documented at the top of `bridge/src/main.ts`.
- **protocol** (`protocol/src/index.ts`): zod schemas for every message (`{v: 1, type, ...}`) on `/ws/ui` and `/ws/plugin`, shared by bridge and web; `tasks.ts` is the task-list parser (A2) both use, so they see the same tasks; `fixtures/` are sample snapshots used by the web mock and tests. The plugin does not use zod — it validates on its own, so C++ must be kept in sync by hand.
- **web** (Svelte 5 runes, Vite): the service sends *raw* Mumble data; the building (floors = top-level channels, corridor, rooms, locking rules, hidden linked channels) is derived **only** in `web/src/lib/model/building.ts` as pure functions (ADR-0007); `model/overview.ts` derives the building overview's directory from it (ADR-0019); the root channel is the lobby with its cafeteria (`Building.lobby`, `model/cafeteria.ts`: size, seats, door; drawn by `ui/cafeteria/`, ADR-0034). `lib/state.svelte.ts` holds the UI state; no optimistic updates — the own channel changes only with the next snapshot (ADR-0003). `lib/adapter/` has the `MumbleAdapter` interface with `MockAdapter` (fixtures, simulated events; URL params `?fixture=sample|edge-cases|vacant|unpaired` or `?mock`, `?debug`, `?talking=0`, `?paired=0` with code 123456) and `LiveAdapter` (`?live` proxies to a service on 127.0.0.1:64080).

The Docker image (`deploy/Dockerfile`) bundles service, built web UI and the plugin bundle (served under `/download`).

## Ruumble Client (separate repo)

A Mumble 1.6 client with Ruumble built in (Ruumble's plugin core compiled into Mumble, the web UI as the whole window) lives in `ruumble-project/ruumble-client` with its own releases (ADR-0025). It pins this repo as a git submodule and compiles `plugin/src` from it, so changes to the plugin core's `MumbleApi` or to `plugin/src/{core,config,discovery,messages,net}.cpp` must keep building there. Its part of the web UI stays here, because the service serves it: `web/src/lib/desk/` and `web/src/lib/ui/desk/`, only active inside Ruumble Client. They talk to the client's `desk` QWebChannel object, whose contract is `client/DeskChannel.h` in the client repo; keep both sides in sync and never break older clients (a released client meets newer services).

## Conventions

- **"What's new" for users** (#17): every change a user notices also goes into `docs/whats-new/next.md`, in the same commit as the change and its `CHANGELOG.md` line: plain, natural English as a native product writer would put it (short sentences, what the user can do or see now, never stiff), sections New / Better / Fixed, a `###` heading per larger change, one line per small one, small screenshots where they help (`pnpm -F @ruumble/web whats-new-shots <name>`, see `web/scripts/whats-new-shots.mjs`). Server and Ruumble Client are not told apart; a change that needs the server update ends with the orange badge `![server update](https://img.shields.io/badge/-server%20update-e67e22)`. Operator-only changes stay out. Rules in `docs/releasing.md`; `tools/release.sh` turns `next.md` into the version's page.
- **i18n** (German + English): web `web/src/lib/i18n/de.ts` is the template defining the `Messages` shape, `en.ts` must match exactly (checked by `test/i18n.test.ts`); plugin texts in `plugin/src/messages.cpp`; board notices in `bridge/src/board/notify.ts`, task board notices in `bridge/src/taskboard/notify.ts`, the nudge notice in `bridge/src/nudge.ts`, the direct-message notice in `bridge/src/chat.ts`, the tube-mail notice in `bridge/src/tube.ts`; the pairing-code and new-key notices in `bridge/src/pairing.ts`, the `/pair` error page in `bridge/src/main.ts`. Unit tests and both Playwright configs run in English (`en-US`), so tests assert the English texts; `web/test/i18n.test.ts` and `web/e2e/i18n.spec.ts` cover the German UI and switching.
- **Engine floor: Chromium 102.** Ruumble Client shows the web UI in Qt WebEngine 6.4 (Chromium 102). CSS or browser APIs newer than that need a fallback (a plain declaration before the new one, `@supports`, or a polyfill loaded only where missing, like the popover polyfill in `web/src/main.ts`); `web/vite.config.ts` builds for `chrome102`. Check such changes in the Desk with `test/run-desk.sh` and `test/cdp.mjs` of the client repo.
- Everything in the repo is English: code, comments, log messages, test titles and data, commits, PRs and docs. German appears only as the German translation of UI, plugin and notice texts and in the tests that check it.
- Versioning and releases: follow `docs/releasing.md` exactly. Feature commits add lines under `## [Unreleased]` in `CHANGELOG.md` and never bump versions; `tools/release.sh <version>` bumps `bridge/package.json` and `web/package.json` (one shared version), the image tags and the changelog and commits `Release <version>`; the plugin version lives in `plugin/CMakeLists.txt` (`project(... VERSION ...)`). Pushing the tag `v<version>` after CI is green runs `.github/workflows/release.yml`, which alone creates the GHCR image and the GitHub release; never create a release by hand.
- **Team workflow** (`docs/workflow.md`, ADR-0026, section "Team and GitHub" below): tickets for the overview, the team commits and pushes to `main` directly after `pnpm lint && pnpm test && pnpm build` (plus e2e or plugin tests when touched), pull requests only when someone wants a second look or for outside contributors. Decisions with wider impact get an ADR in `docs/decisions/` (short MADR; ADRs Claude decides are marked "proposed"). ADR numbers are shared with `ruumble-project/ruumble-site-office` (`docs/decisions/`), `ruumble-client` (`docs/`) and `ruumble-foundation`: a new ADR takes the next number after the highest in any of them, so look there first. When code diverges from an ADR, add a "Current state" note instead of rewriting it.

## Team and GitHub (read before any git or gh action)

Several people work on this repo, each with their own Claude Code; these rules hold for every instance, whatever the
personal settings say about style. The full flow is `docs/workflow.md`.

- **Start of a session**: `gh auth status` (the skills need the GitHub CLI; if it is not logged in, ask the person to
  run `gh auth login`), `git status`, the checked-out branch, and `git pull --ff-only` on `main`.
- **Tickets** keep the overview: work that takes more than a few minutes has a GitHub issue; offer `/new-ticket` when
  there is none. Skills: `/ticket <n>` works an issue to a commit on `main`, `/new-ticket` writes one.
- **The team works on `main` directly** (Kevin, Simon, Bert; GitHub roles admin, maintain, write): pull, commit, run
  the checks (`pnpm lint && pnpm test && pnpm build` (plus e2e or plugin tests when touched)), push. No pull request and no approval needed. Commits are one line in English, ending
  with `(#<issue>)`; the commit that completes a ticket ends with `(fixes #<issue>)`, so GitHub closes it. CI runs on
  every push to `main`; if it turns red, fixing it comes first.
- **Pull requests are optional** inside the team: open one when the person wants a second look (bigger changes,
  something risky), on a branch `<issue>-<slug>`; the author merges with *Squash and merge* once CI is green (the
  title, one line without a number, becomes the commit; GitHub adds the PR number). Several people working on the
  same ticket at once also use a branch.
- **What GitHub enforces** (ruleset on `main`): no force pushes, no deletion of `main`; everyone else (outside
  contributors without write access, working from a fork) needs a pull request with the required checks green
  (`Lint, Test, Build (Node)`, `Web UI in the browser (Playwright)`, `Build and test plugin (C++)`,
  `Cross-build and test plugin for Windows (MinGW, Wine)`, `Mumble interfaces unchanged`) and a team member to merge it. The team roles bypass this.
- **Claude** pushes to `main` when it works for a team member and the checks pass; it never force-pushes and never
  rewrites published history. Pushing counts as asked when the person asked for the change or used `/ticket`;
  personal settings that forbid pushing win (then name the commands instead). A rejected push means the account is not
  in the team: push a branch and open a pull request instead.
- **Labels**: `bug`, `enhancement`, `task` (kind), `client`, `web`, `service`, `plugin`, `ops` (part), `needs-decision`
  and `blocked` (do not start), `good first issue`. Ask before working on a ticket assigned to someone else.
- **Writing style** in everything committed: English, no em or en dashes (use a hyphen with spaces, a colon or a new
  sentence), commit messages one line without trailers.

## Tasks, ideas, roadmap

Open questions and planned tasks go in `TODO.md`, ideas in `IDEAS.md`, a roadmap planned by the AI (optional) in `ROADMAP.md` (repository root; structure and rules in `~/.claude/CLAUDE.md`). All three are committed and pushed: no credentials, personal data, internal URLs, hostnames or IPs. Never implement anything from `IDEAS.md` without explicit approval.

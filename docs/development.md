# Developer guide

## Requirements

| Tool | Version | Used for |
|---|---|---|
| Node.js | 22 (see `.nvmrc`) | service, web UI, protocol |
| pnpm | via corepack (`corepack enable`), version from `package.json` | package management (workspace) |
| CMake, g++ | CMake ≥ 3.20, C++17 | plugin |
| OpenSSL headers | e.g. `libssl-dev` | plugin (WebSocket over TLS) |
| MinGW-w64, Wine | optional: `g++-mingw-w64-x86-64-posix`, `wine` | Windows plugin (cross build, tests) |
| Docker | current | local stack with a real Mumble, live tests, image |

On the first CMake run the plugin downloads its dependencies (nlohmann/json, IXWebSocket, doctest; for Windows also Mbed TLS).

## Layout

| Folder | Contents |
|---|---|
| `protocol/` | messages between plugin, service and web UI (zod), fixtures, generated JSON Schema |
| `bridge/` | service (Node, Fastify): read-only Ice, WebSocket, board (SQLite) |
| `web/` | web UI (Svelte 5, Vite): building, elevator, board; mock adapter for development |
| `plugin/` | Mumble plugin (C++17, plugin API 1.0) |
| `third_party/mumble/` | the two interface files from Mumble, unmodified ([README](../third_party/mumble/README.md)) |
| `deploy/` | Dockerfile (with `Dockerfile.dockerignore`), Compose templates for operation, local stack for tests |
| `tools/` | `update-mumble-interfaces.sh`; `live-test/`: setup script, test bot and client images for live tests |
| `docs/` | architecture decisions, analyses, guides |

## Build and test

```sh
corepack enable
pnpm install
pnpm lint && pnpm test && pnpm build      # all packages: type checks, unit tests, build
pnpm -F @ruumble/web e2e                   # browser tests (Playwright) against the mock
```

Plugin:

```sh
cmake -S plugin -B plugin/build -DCMAKE_BUILD_TYPE=Release
cmake --build plugin/build -j
(cd plugin/build && ctest --output-on-failure)
# → plugin/build/ruumble-<version>.mumble_plugin
```

Windows plugin, cross-compiled on Linux ([ADR-0013](decisions/0013-windows-plugin.md)):

```sh
cmake -S plugin -B plugin/build-win -DCMAKE_TOOLCHAIN_FILE=cmake/mingw-w64.cmake -DCMAKE_BUILD_TYPE=Release
cmake --build plugin/build-win -j
wine plugin/build-win/ruumble_tests.exe
# → plugin/build-win/ruumble.dll; with -DRUUMBLE_BUNDLE_EXTRA=<path>/ruumble.dll the Linux build puts both into one bundle
```

The Docker image does this itself: its bundle contains `libruumble.so` and `ruumble.dll`. The live tests only cover Linux, so test changes to `plugin.cpp`, `net.cpp` or `config.cpp` by hand in a Mumble client on Windows.

Service image (contains the web UI and the plugin):

```sh
docker build -f deploy/Dockerfile -t ruumble:<version> .
docker buildx build -f deploy/Dockerfile --target plugin-bundle -o dist .   # only the plugin bundle, into dist/
```

## Developing the web UI

```sh
pnpm -F @ruumble/web dev                   # http://localhost:5173
```

In the dev server the web UI runs against the **mock** by default (a simulated Mumble with sample data). URL parameters:

| Parameter | Effect |
|---|---|
| `?fixture=sample` / `edge-cases` / `vacant` / `unpaired` | choose sample data (sample building / edge cases / vacant / not paired) |
| `?mock` | force the mock, e.g. in `vite preview`, with the default fixture |
| `?paired=0` | browser not paired yet: "Pair this browser", code `123456` pairs (ADR-0012) |
| `?debug` | debug panel (switch fixture, disconnect plugin, create channels …) |
| `?talking=0` | turn off simulated talking events |
| `?live` | against a running service on `127.0.0.1:64080` (proxy for `/ws`, `/api`, `/avatar`, `/download`, `/pair`) |

### Icons

`web/public/icon.svg` and `icon-maskable.svg` (full-bleed background, plan inside the safe zone) are the sources. `tools/gen-icons.sh` (needs ImageMagick) renders the PNGs, the Apple touch icon and `favicon.ico` from them; the 16 px favicon is drawn pixel by pixel in the script. Rerun it after changing an SVG and commit the output. The release zips them as `ruumble-icons.zip`.

### Static demo

`pnpm -F @ruumble/web build:demo` builds the web UI in the Vite mode `demo` with a relative base into `web/dist-demo`: it always runs against the mock, and the plugin download links to the latest release. It can be served from any static web server; it is not deployed anywhere (the GitHub Pages deployment was dropped on 2026-11-04).

## Translations

The web UI, the plugin and the board notices speak German and English.

- **Web UI:** `web/src/lib/i18n/`. `de.ts` is the template and defines the shape (`Messages`); `en.ts` must have exactly the same shape. `t()` from `index.svelte.ts` returns the dictionary of the current language (reactive). Detection: the first of the browser's languages (`navigator.languages`) that is German or English wins, otherwise English; a choice made with the language button in the user menu overrides this and is stored in the browser. The unit test `web/test/i18n.test.ts` checks that both dictionaries match.
- **Plugin:** messages in `plugin/src/messages.cpp`. The language comes from `LC_ALL`, then `LC_MESSAGES`, then `LANG` (on Windows, if none is set, the Windows display language): `de…` gives German, anything else English.
- **Board notices** in the Mumble log: `bridge/src/board/notify.ts`, in the language each recipient's plugin reports (German if none is reported). The same applies to the pairing-code notice (`bridge/src/pairing.ts`); the error page of an invalid pairing link (`bridge/src/main.ts`) follows the browser's language.
- **Browser tests:** `web/playwright.config.ts` and `web/playwright.live.config.ts` pin the browser locale to `en-US`, so tests match English texts. `web/e2e/i18n.spec.ts` covers the German UI (with a `de-DE` browser) and the language switch in both directions.

## Local stack with a foundation node

On the branch `foundation-api` (site office ADR-0038), `deploy/local/` starts a Ruumble Foundation node, built from
its repo, and the Ruumble service, which reads the node through its API socket. The foundation trusts a fixed
**test** admin (`tools/live-test/admin/`, key in the repo), and `setup.cjs` builds the test building as that admin
over the Mumble protocol:

```sh
docker compose -f deploy/local/docker-compose.yml up -d --build
(cd tools/live-test && pnpm install && pnpm gen && node src/setup.cjs)   # channels, permissions, description
# web UI: http://127.0.0.1:64080 – pair through a test client:
deploy/local/run-client.sh ubuntu Anna     # headless Mumble client with plugin; pairing link in deploy/local/out/Anna/pair-url.txt
```

Build the client images once: see [tools/live-test/README.md](../tools/live-test/README.md). Without a local
plugin build, take the plugin from the service image: `docker cp $(docker create ruumble:local):/app/plugin/. <dir>`,
unzip the `.mumble_plugin` there and pass `PLUGIN_DIR=<dir>`.

Environment variables for the local stack:

| Variable | Used by | Default | Effect |
|---|---|---|---|
| `FOUNDATION_REF` | `deploy/local/docker-compose.yml` | `main` | branch, tag or commit of `ruumble-foundation` the node is built from |
| `CLIENT_LANG` | `deploy/local/run-client.sh` | `de_DE.UTF-8` | `LANG` of the test client, and thus the plugin's language (e.g. `CLIENT_LANG=en_US.UTF-8`) |
| `BRIDGE_URL` | `deploy/local/run-client.sh` | `http://ruumble:64080` | fixed service address for the plugin; empty = discover it from the root channel description |
| `PLUGIN_DIR` | `deploy/local/run-client.sh` | `plugin/build` | directory with another plugin build |

## Live tests

A foundation node, the real service, headless clients with the real plugin:

```sh
pnpm -F @ruumble/web exec playwright test -c playwright.live.config.ts
RUUMBLE_CLIENT=debian pnpm -F @ruumble/web exec playwright test -c playwright.live.config.ts   # other client
```

Prerequisites: the local stack is running, the plugin is built, the client images exist. `setup.cjs` creates
channels but never deletes them; reset the node with `docker compose -f deploy/local/docker-compose.yml down -v`.
Voice goes over UDP (foundation#5), so the test for two clients expects Ben to be heard within 10 s; the local stack
maps the UDP port as well. The avatar test registers a bot as the test admin and checks that its avatar reaches the web UI (site office ADR-0041).

On GitHub the live tests run as the workflow `.github/workflows/live.yml` with Ubuntu and Debian clients (Fedora's
Mumble 1.4 is older than the foundation accepts, site office ADR-0030); on
the branch it is started by hand: `gh workflow run live.yml --ref foundation-api` (input `foundation` for another
foundation ref).

## Updating the Mumble interfaces

A weekly GitHub workflow (`mumble-release-watch.yml`) reports new Mumble releases as an issue, with the diff of the interface files, and starts the live tests against the new release. This also catches behaviour changes that a diff does not show. The release is taken over locally: say "Update alles" ("update everything") in Claude Code in this repo (skill `.claude/skills/update-all`: interface files, fixes, all checks). Ruumble Client's Mumble tag and patch are taken over in [ruumble-project/ruumble-client](https://github.com/ruumble-project/ruumble-client). Only the interface files:

```sh
tools/update-mumble-interfaces.sh v1.6.870     # desired tag
```

Then check the changes against [mumble-interfaces.md](mumble-interfaces.md) and run the live tests. The files under `third_party/mumble/` are never edited by hand; CI checks their checksums.

## Releasing

See [releasing.md](releasing.md): `tools/release.sh <version>`, push, wait for CI, push the tag `v<version>`; the workflow **Release** publishes the image and the GitHub release.

A build between releases (e.g. for one's own server) names its commit, so `/api/version` and the start log show exactly what runs:

```sh
docker build -f deploy/Dockerfile --build-arg BUILD_VERSION="$(git describe --tags --dirty | sed 's/^v//')" -t ruumble:<version> .
```

## Contributing

- Tickets, branches and pull requests as in [workflow.md](workflow.md): one branch per issue, `pnpm lint && pnpm test && pnpm build` (plus e2e or plugin tests when touched) before pushing, commit messages in English, squash merge after review.
- CI (`.github/workflows/ci.yml`) checks interfaces, lint, tests, build, browser tests and the plugin.
- Record decisions with wider impact as an ADR under [decisions/](decisions/README.md).

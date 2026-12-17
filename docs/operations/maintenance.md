# Backup and updates

[← Setting up Ruumble](../operations.md)

Ruumble keeps its data in the Docker volume `ruumble-data`: the paired browsers and the boards. Mumble's data is not touched.

## Back up

**The board, while Ruumble is running** (a consistent copy of the database, then the attachments):

On the branch `foundation-api` the board, its files and the building settings are kept by the Ruumble Foundation
node (site office ADR-0038): back up the node's data directory instead (`store.db` and `blobs/`).

**The whole volume**, e.g. before an update:

```sh
docker run --rm -v ruumble-data:/d -v <backup-dir>:/b alpine tar czf /b/ruumble-data-$(date +%Y%m%d-%H%M%S).tgz -C /d .
```

## Update

1. Back up the volume (above).
2. Change the image tag in the Compose file, e.g. `ghcr.io/ruumble-project/ruumble:0.43.0`. The versions and what changed: [releases](https://github.com/ruumble-project/ruumble-server/releases) and [CHANGELOG.md](../../CHANGELOG.md), which also lists anything to do when updating.
3. `docker compose up -d`

If the release notes mention a new plugin version, users download the plugin again from Ruumble's start page and install it over the old one.

## Roll back

Set the previous image tag, restore the volume backup from before the update, and start again:

```sh
docker compose down
docker run --rm -v ruumble-data:/d -v <backup-dir>:/b alpine sh -c 'rm -rf /d/* && tar xzf /b/<backup>.tgz -C /d'
docker compose up -d
```

## Remove Ruumble

```sh
cd <folder of Ruumble's Compose file> && docker compose down
```

Mumble keeps running unchanged. `docker volume rm ruumble-data` also deletes the boards and pairings. If you changed Mumble for Ruumble, you can restore Mumble's backed-up Compose file.

## The board's storage

- **Where:** `/data/board.sqlite` (SQLite) and attachments under `/data/board/` in the volume. Identical files are stored only once.
- **Limits** (defaults, see Settings below): files up to 10 MB each; posts are kept for 365 days (1–3650); attachments may use 2048 MB ( at least 10) in total, and when that is full the oldest posts with attachments are deleted. Posts of deleted channels are kept for 7 days. Cleanup runs hourly. A value outside its range stops the service at start with a message naming it.
- **Usage:** building care (the plant beside the building in the building overview, for building admins) shows storage per floor; `curl http://<address>:64080/healthz` shows `"board":{"usedMB":…,"quotaMB":…}`.
- **Care:** Mumble admins delete old posts, clear or export a board, move a board to a recreated room and remove the data of deleted rooms and floors from the plants in the web UI ([ADR-0014](../decisions/0014-care-of-the-stored-data.md)).
- **Paired browsers:** everyone sees their own under "My keys" in the user menu; admins see and revoke everyone's in the building maintenance ([ADR-0015](../decisions/0015-key-cabinet.md)).
- **Settings:** retention, quota, largest attachment, how long data of deleted rooms is kept, the Mumble notice for new posts and the tube mail bandwidth  are changed by admins in the building maintenance (the wrench at the entrance); the environment variables are only the defaults. The values are stored in `board.sqlite` and are part of its backup ([ADR-0016](../decisions/0016-building-maintenance.md)).

## Building the image yourself

Instead of the published image, in a clone of the repository:

```sh
docker build -f deploy/Dockerfile -t ruumble:<version> .
docker save ruumble:<version> | gzip | ssh <server> 'gunzip | docker load'
```

and set `image: ruumble:<version>` in the Compose file.

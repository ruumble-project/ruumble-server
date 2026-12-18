# Coming from Murmur

[← Setting up Ruumble](../operations.md)

Up to 0.43, Ruumble read a Murmur (Mumble server) through Ice. From 0.50 on, Ruumble Foundation takes Murmur's place: Mumble clients connect to the foundation, and the service talks to it over a Unix socket. This page moves an existing **Murmur 1.5** server and its Ruumble service over. Channels, permissions, registered users, bans and avatars come along, and so do the boards, the room equipment, the task boards and the paired browsers.

The steps assume the official Murmur Docker image `mumblevoip/mumble-server` and the old Ruumble service with its volume `ruumble-data`. Plan for a short break: Murmur is stopped before the foundation starts.

## 1. Stop Murmur and the old service

In the folders of their Compose files:

```sh
docker compose stop
```

`stop` keeps the containers, so their data can still be copied. From here on nothing writes to Murmur's database.

## 2. Back up

Murmur's database is a file in its data directory: `mumble-server.sqlite` or `murmur.sqlite`, depending on how it was installed. With the official Docker image it is `/data/murmur.sqlite` in the container's volume. In a new, empty folder for the foundation:

```sh
mkdir -p backup import
docker cp mumble-server:/data/. backup/mumble-data/
docker run --rm -v ruumble-data:/d -v "$PWD/backup":/b alpine tar czf /b/ruumble-data.tgz -C /d .
cp backup/mumble-data/murmur.sqlite import/murmur.sqlite   # a package install may call it mumble-server.sqlite
```

Keep Murmur's ini file (or its `MUMBLE_CONFIG_*` settings in its Compose file) at hand: some of its settings are carried over by hand in step 6. Note Murmur's port too, if it was not 64738.

## 3. Check what comes over

```sh
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/import":/m:ro \
  ghcr.io/ruumble-project/ruumble-foundation:0.1.1 murmur-check /m/murmur.sqlite
```

It prints the numbers of channels, users, groups, ACL entries and bans that come over, and one line `left out: …` for everything that does not. It writes nothing.

**What comes over:** channels with their ids, positions, descriptions and links, ACLs and groups, registered users with their certificate, bans, and in step 7 the avatars. Because channels and users keep their ids, the boards and the equipment find their rooms again.

**What does not:**

- **SuperUser.** The foundation has no SuperUser; the people in its admins file have every permission instead (step 6).
- **Users registered without a certificate**, e.g. with a password only. They cannot log in to the foundation; they connect again and are registered anew. Their group memberships and ACL entries are left out too.
- **Stored channel listeners.** The foundation keeps listening for the session only.
- **Further virtual servers.** Only the first one is imported.
- **Murmur's log**, and its settings except those in step 6.

## 4. Prepare the folder

Fetch the template and `setup.sh` into the same folder and run it:

```sh
curl -fsSLO https://raw.githubusercontent.com/ruumble-project/ruumble-server/main/deploy/compose/foundation-with-ruumble.docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/ruumble-project/ruumble-server/main/deploy/compose/setup.sh
sh setup.sh
```

It creates `docker-compose.yml` and the folder `config/` with the admins file. Do not start anything yet.

## 5. Keep Murmur's certificate

Mumble clients have accepted Murmur's certificate. Write it out, so they are not asked to accept a new one:

```sh
mkdir -p tls
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/import":/m:ro -v "$PWD/tls":/out \
  ghcr.io/ruumble-project/ruumble-foundation:0.1.1 murmur-tls /m/murmur.sqlite /out/cert.pem /out/key.pem
sudo chown 65532 tls/key.pem   # the key stays readable by its owner only: the foundation's user
```

If Murmur used a certificate of its own (e.g. Let's Encrypt, `sslCert` and `sslKey` in the ini), put those files into `tls/` instead. A renewed certificate is taken without a restart.

## 6. Set up the foundation

In `docker-compose.yml`:

1. **The admins file.** Put your own certificate hash into `config/admins.txt` (Mumble: user information of yourself, "Certificate hash"). It takes SuperUser's place.
2. **The certificate.** Add the folder `tls/` as a volume and the two flags, instead of the template's commented `-cert` and `-key` lines.
3. **The server password**, if Murmur had one (`serverpassword` in the ini, or `MUMBLE_CONFIG_SERVERPASSWORD`): write it as one line into `config/password`, `chmod 644 config/password`, and uncomment `-password-file=/config/password`. Like Murmur, the foundation asks only people who are not registered.
4. **Murmur's other settings** that clients notice, as flags under `command:`. Only the ones you had set:

   | Murmur (ini) | Foundation flag |
   |---|---|
   | `registerName` | `-name=…` |
   | `welcometext` | `-welcome=…` |
   | `defaultchannel` | `-default-channel=…` (the channel's id stays the same) |
   | `users` | `-max-users=…` |
   | `imagemessagelength` | `-image-message-length=…` |

   If Murmur listened on another port than 64738, change `-listen=:64738` and both `ports:` lines to it, so clients find the server where they knew it.
5. **The import.** Add the folder `import/` as a volume and the import flag. The foundation's user reads it: `chmod 755 import && chmod 644 import/murmur.sqlite`.

The foundation's part then looks like this (the template's comments left out):

```yaml
  foundation:
    image: ghcr.io/ruumble-project/ruumble-foundation:0.1.1
    command:
      - -listen=:64738
      - -data=/data
      - -api=/run/ruumble/foundation.sock
      - -admins=/config/admins.txt
      - -cert=/tls/cert.pem
      - -key=/tls/key.pem
      - -name=Our office
      - -import-murmur=/import/murmur.sqlite
      - -import-textures=/import/murmur.sqlite
    volumes:
      - foundation-data:/data
      - foundation-run:/run/ruumble
      - ./config:/config:ro
      - ./tls:/tls:ro
      - ./import:/import:ro
```

## 7. Start the foundation

Remove the old containers now: `docker compose down` in the folders of Murmur and the old service. That frees Murmur's port and the container name `ruumble`; the volumes stay. Then:

```sh
docker compose up -d foundation
docker logs -f ruumble-foundation
```

The log says `import done` with the numbers from step 3, then `avatars imported` (the avatars follow the users they belong to). Both imports go only into an empty store: once there is data, they are refused (`import refused`, `avatar import refused`), so the flags do nothing at a later start.

Then remove both import flags and the `./import` volume, run `docker compose up -d foundation` once more, and delete the folder `import/`: the database holds Murmur's private key and the users' data. The copies in `backup/` stay your way back.

Clients that connected by IP address may be asked to accept the certificate again if it changed, e.g. because Murmur's certificate was not kept. That is a question once per client.

## 8. Start the new service

The new service uses the **same data volume** as the old one. The template names it `ruumble-data`, like the old template; if yours had another name, change it in `docker-compose.yml`. Then:

```sh
docker compose up -d
docker logs -f ruumble
```

At its first start the service takes its old files over into the foundation, once, and renames each to `*.imported`: nothing is deleted.

| Old file | What it held | Log line |
|---|---|---|
| `tokens.json` | the paired browsers: nobody needs to pair again | `Keys taken over by the foundation` |
| `equipment.json` | the room equipment | `Equipment taken over by the foundation` |
| `taskboard.json` | the task boards | `Task board taken over by the foundation` |
| `board.sqlite` with `board/` | the boards with their files and the building settings | `Board taken over by the foundation` |

Statuses are not carried over: everyone sets theirs again. The keys are tried again every few seconds until they are in; if the equipment, the task board or the board fails, the log says `not taken over yet` and the service tries again at its next start.

## 9. Check

```sh
curl http://<address>:64080/healthz      # → {"foundation":"ok",…}
```

Connect with Mumble: the channels are there, and registered users keep their names. The root channel description still has its `ruumble:` line, so the plugins find Ruumble at the same address as before.

The plugin works with Mumble 1.5 or newer. The foundation refuses older clients with "Ruumble needs Mumble 1.5 or later": users of Mumble 1.4 update first.

From now on the boards and all other data live in the foundation's volume `foundation-data`: back that up ([backup and updates](maintenance.md)).

## Going back

Stop the new containers (`docker compose down`), start Murmur and the old Ruumble with their old Compose files and image tags, and restore the old volume from `backup/ruumble-data.tgz` (see [roll back](maintenance.md#roll-back)), because the new service renamed its files. Changes made on the foundation in the meantime stay behind.

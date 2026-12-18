#!/bin/sh
# Prepares the template foundation-with-ruumble.docker-compose.yml (https://github.com/ruumble-project/ruumble-server):
# creates the folder config/ with an admins file and prints the remaining steps. Run it in the folder of the Compose
# file; running it again changes nothing.
set -eu
cd "$(dirname "$0")"

mkdir -p config
if [ -f config/admins.txt ]; then
  echo "config/admins.txt exists, kept"
else
  cat > config/admins.txt <<'TEXT'
# Certificate hashes of the people with every permission on this server (create and edit channels, set permissions,
# register users), one per line. Mumble shows your hash in the user information of yourself ("Certificate hash").
# After a change: docker compose restart foundation
TEXT
  echo "config/admins.txt created"
fi
# the container's user (uid 65532) reads the folder and the admins file (a key put here stays as its owner set it)
chmod 755 config && chmod 644 config/admins.txt
[ -f docker-compose.yml ] || [ ! -f foundation-with-ruumble.docker-compose.yml ] || cp foundation-with-ruumble.docker-compose.yml docker-compose.yml

address="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<TEXT

Next steps:
  1. docker compose up -d
  2. Connect with Mumble to ${address:-<address of this server>} (port 64738) and accept the certificate once.
     Copy your certificate hash (user information of yourself) into config/admins.txt, then:
       docker compose restart foundation
  3. In Mumble, add this line to the description of the top (root) channel:
       ruumble: http://${address:-<address of this server>}:64080
  4. Open http://${address:-<address of this server>}:64080 in the browser: it offers the plugin for Mumble.
TEXT

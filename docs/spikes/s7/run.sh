#!/bin/sh
# Tries the calls of ADR 0025 on a real Sonarr and Radarr. They live on a network of their own, without
# an indexer or a download client, so nothing can be downloaded. Everything is removed afterwards.
#
#   DOCKER="sudo docker" sh run.sh
set -eu
D=${DOCKER:-docker}
KEY=$(od -An -N16 -tx1 /dev/urandom | tr -d " \n")
cleanup() {
  $D rm -f dfarr-sonarr dfarr-radarr dfarr-node >/dev/null 2>&1 || true
  $D network rm dfarr >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
$D network create dfarr >/dev/null
$D run -d --name dfarr-sonarr --network dfarr -e SONARR__AUTH__APIKEY=$KEY \
  "lscr.io/linuxserver/sonarr:${SONARR:-latest}" >/dev/null
$D run -d --name dfarr-radarr --network dfarr -e RADARR__AUTH__APIKEY=$KEY \
  "lscr.io/linuxserver/radarr:${RADARR:-latest}" >/dev/null
for a in sonarr radarr; do
  $D exec dfarr-$a sh -c 'mkdir -p /lib-a /lib-b && chown abc:abc /lib-a /lib-b' 2>/dev/null \
    || { sleep 5; $D exec dfarr-$a sh -c 'mkdir -p /lib-a /lib-b && chown abc:abc /lib-a /lib-b'; }
done
$D run --rm --name dfarr-node --network dfarr -i -e KEY=$KEY node:24-alpine \
  node --input-type=module - <"$(dirname "$0")/try.mjs"

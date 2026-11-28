#!/bin/sh
# The board container's start (#710): writes the board's settings from the environment, then runs Caddy.
# web/ stays read-only: the settings file Caddy serves at /js/config.js is a copy with Vikunja's address filled in.
set -eu
mkdir -p /gen/js
sed "s#^export const VIKUNJA = .*#export const VIKUNJA = '${VIKUNJA_URL%/}';#" /srv/web/js/config.js > /gen/js/config.js
exec caddy run --config /docker/Caddyfile --adapter caddyfile

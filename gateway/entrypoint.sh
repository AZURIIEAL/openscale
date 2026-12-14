#!/bin/sh
# Starts Caddy. Sign-in is the control-plane's job now (accounts, and
# forward_auth for the embedded tools; see the Caddyfile), so the gateway
# needs no secrets of its own.
set -eu
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile

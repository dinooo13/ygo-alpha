#!/usr/bin/env bash
# Smoke test for the Docker setup (compose.yaml, compose.build.yaml,
# Dockerfile), run by .github/workflows/docker.yml. Builds the image once
# from the checkout, then starts it the way a self-hoster would: a custom
# host port, a data folder outside the checkout, the image's own user and a
# Synology-style uid:gid. Each run signs up, restarts and signs in again, so
# the database must persist in the host folder.
#
# A last run updates the card catalog, by hand (`sync-catalog`) and at a set
# time (NUXT_CATALOG_SYNC_TIME), against made-up card data
# (scripts/fake-card-sources.mjs): nothing is fetched from the real sources.
#
# With SMOKE_SAVE_IMAGE=<file>, the tested image is written to that file
# (`docker save`) once every scenario has passed; the workflow publishes it.
#
# Needs Docker with Compose >= 2.24, curl, jq and sudo (the data folders
# belong to other uids). Run it from a checkout without a `.env`: compose.yaml
# hands that file to the container, which would change what is tested.
set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
project=ygo-alpha-smoke
tmp=$(mktemp -d)
env_file="$tmp/smoke.env"
secret=$(openssl rand -hex 32)
save_image=${SMOKE_SAVE_IMAGE:-}
published=ghcr.io/dinooo13/ygo-alpha:latest
# The smoke test's own image name, so a run neither uses nor removes a
# ygo-alpha:local you built yourself.
image=ygo-alpha-smoke:local
printf 'services:\n  app:\n    image: %s\n' "$image" > "$tmp/smoke.yaml"

# Shell variables win over the env file in Compose interpolation.
unset NUXT_BETTER_AUTH_SECRET NUXT_PUBLIC_BETTER_AUTH_URL \
  YGO_ALPHA_PORT YGO_ALPHA_DATA_DIR YGO_ALPHA_USER YGO_ALPHA_IMAGE \
  COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES

if [ -e "$repo/.env" ]; then
  echo "error: $repo/.env exists; compose.yaml passes it to the container." >&2
  echo "Run this in a clean checkout (as CI does) or move .env aside." >&2
  exit 1
fi

# compose.yaml alone, as it runs for someone who pulls the published image.
compose_pull() {
  docker compose -f "$repo/compose.yaml" -p "$project" --env-file "$env_file" "$@"
}

# compose.yaml with compose.build.yaml, as for a build from source.
compose_build() {
  docker compose -f "$repo/compose.yaml" -f "$repo/compose.build.yaml" \
    -p "$project" --env-file "$env_file" "$@"
}

# The build from source under the smoke test's own image name.
compose() {
  compose_build -f "$tmp/smoke.yaml" "$@"
}

cleanup() {
  local status=$?
  if [ -s "$env_file" ]; then
    if [ "$status" -ne 0 ]; then
      echo "::group::docker compose logs"
      compose logs --no-color || true
      echo "::endgroup::"
    fi
    compose down -v --rmi all >/dev/null 2>&1 || true
  fi
  sudo rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# write_env <port> <data dir> [<uid:gid>]: the settings a self-hoster would
# put in .env. Empty port/dir = leave the compose default.
write_env() {
  {
    echo "NUXT_BETTER_AUTH_SECRET=$secret"
    if [ -n "$1" ]; then echo "YGO_ALPHA_PORT=$1"; fi
    if [ -n "$2" ]; then echo "YGO_ALPHA_DATA_DIR=$2"; fi
    if [ -n "${3:-}" ]; then echo "YGO_ALPHA_USER=$3"; fi
  } > "$env_file"
}

# assert_config <port> <data dir> <uid:gid or empty>: what Compose makes of the
# env file. Empty user = none set, so the image's own user applies.
assert_config() {
  compose config --format json | jq -e \
    --arg port "$1" --arg data "$2" --arg user "$3" '
      .services.app as $app
      | ($app.ports | length) == 1
      and ($app.ports[0].published | tostring) == $port
      and ($app.ports[0].target | tostring) == "3000"
      and $app.environment.NUXT_PUBLIC_BETTER_AUTH_URL == "http://localhost:\($port)"
      and $app.environment.NITRO_PORT == "3000"
      and $app.environment.NUXT_DB_FILE_PATH == "/app/data/app.db"
      and ($app.user // "") == $user
      and $app.volumes[0].source == $data
      and $app.volumes[0].target == "/app/data"
    ' > /dev/null || {
    compose config >&2
    fail "compose config does not match port $1, data $2, user $3"
  }
}

wait_for_login() {
  for _ in $(seq 1 90); do
    if curl -fsS -o /dev/null "http://localhost:$1/login" 2> /dev/null; then
      return 0
    fi
    sleep 1
  done
  fail "http://localhost:$1/login did not answer within 90 s"
}

# auth <path> <origin> <json body>: prints the HTTP status. Better Auth checks
# the Origin header against NUXT_PUBLIC_BETTER_AUTH_URL; the Sec-Fetch-*
# headers make the request look like a browser's.
auth() {
  curl -sS -o "$tmp/response.json" -w '%{http_code}' \
    -X POST "http://localhost:$port/api/auth/$1" \
    -H 'Content-Type: application/json' \
    -H "Origin: $2" \
    -H 'Sec-Fetch-Site: same-origin' -H 'Sec-Fetch-Mode: cors' -H 'Sec-Fetch-Dest: empty' \
    --data "$3"
}

expect_status() {
  local want=$1 got=$2 what=$3
  if [ "$got" != "$want" ]; then
    cat "$tmp/response.json" >&2 || true
    fail "$what: HTTP $got, expected $want"
  fi
}

docker compose version

echo "== Configuration"
: > "$env_file"
if compose config > /dev/null 2> "$tmp/config.err"; then
  fail "compose config accepted a missing NUXT_BETTER_AUTH_SECRET"
fi
grep -q 'Set NUXT_BETTER_AUTH_SECRET' "$tmp/config.err" ||
  fail "unexpected error without a secret: $(cat "$tmp/config.err")"
write_env '' ''
assert_config 3000 "$repo/data" ''

# compose.yaml alone builds nothing and runs the published image, or the one
# YGO_ALPHA_IMAGE names; compose.build.yaml builds ygo-alpha:local instead.
compose_pull config --format json | jq -e --arg image "$published" '
    .services.app.image == $image and .services.app.build == null
  ' > /dev/null || fail "compose.yaml alone does not run $published"
pinned=ghcr.io/dinooo13/ygo-alpha:sha-1a2b3c4
echo "YGO_ALPHA_IMAGE=$pinned" >> "$env_file"
compose_pull config --format json | jq -e --arg image "$pinned" '
    .services.app.image == $image
  ' > /dev/null || fail "compose.yaml ignores YGO_ALPHA_IMAGE"
compose_build config --format json | jq -e --arg context "$repo" '
    .services.app.image == "ygo-alpha:local"
    and .services.app.build.context == $context
    and .services.app.build.dockerfile == "Dockerfile"
  ' > /dev/null || fail "compose.build.yaml does not build ygo-alpha:local from $repo"
write_env '' ''

echo "== Build"
compose build

port3000_was_free=true
if curl -s -o /dev/null --max-time 3 http://localhost:3000/; then
  port3000_was_free=false
fi

# scenario <name> <port> <uid:gid> <user flag>: <user flag> 'default' leaves
# YGO_ALPHA_USER unset.
scenario() {
  local name=$1 uid_gid=$3 user_flag=$4
  port=$2
  local data="$tmp/data-$name"
  local url="http://localhost:$port"
  local email="smoke-$name@example.com" password="smoke-password-$name"
  echo "== Scenario $name: port $port, user $uid_gid"

  mkdir -p "$data"
  sudo chown "$uid_gid" "$data"
  if [ "$user_flag" = default ]; then
    write_env "$port" "$data"
    assert_config "$port" "$data" ''
  else
    write_env "$port" "$data" "$uid_gid"
    assert_config "$port" "$data" "$uid_gid"
  fi

  compose up -d --no-build
  wait_for_login "$port"

  sudo test -s "$data/app.db" || fail "$data/app.db is missing or empty"
  [ "$(sudo stat -c %u:%g "$data/app.db")" = "$uid_gid" ] ||
    fail "app.db belongs to $(sudo stat -c %u:%g "$data/app.db"), expected $uid_gid"
  [ "$(compose exec -T app sh -c 'echo "$(id -u):$(id -g)"')" = "$uid_gid" ] ||
    fail "the app does not run as $uid_gid"
  if $port3000_was_free && curl -s -o /dev/null --max-time 3 http://localhost:3000/; then
    fail "something answers on host port 3000"
  fi

  local body
  body=$(jq -nc --arg e "$email" --arg p "$password" --arg n "Smoke $name" \
    '{email: $e, password: $p, name: $n}')
  expect_status 200 "$(auth sign-up/email "$url" "$body")" "sign-up"

  # Login from any other origin than NUXT_PUBLIC_BETTER_AUTH_URL is refused
  # (the docs' "URL rule").
  local login
  login=$(jq -nc --arg e "$email" --arg p "$password" '{email: $e, password: $p}')
  expect_status 403 "$(auth sign-in/email "http://127.0.0.1:$port" "$login")" "sign-in from another origin"

  compose down
  compose up -d --no-build
  wait_for_login "$port"
  expect_status 200 "$(auth sign-in/email "$url" "$login")" "sign-in after a restart"
  jq -e --arg e "$email" '.user.email == $e' "$tmp/response.json" > /dev/null ||
    fail "sign-in answered without the user"

  compose down
}

scenario default 8765 1001:1001 default
scenario synology 8766 1026:100 custom

# compose with the made-up card data loaded into every Node.js process of the
# container; the image itself is the one that gets published.
compose_catalog() {
  compose_build -f "$tmp/smoke.yaml" -f "$tmp/catalog.yaml" "$@"
}

# write_catalog_override [<extra environment line>...]
write_catalog_override() {
  {
    printf 'services:\n  app:\n    volumes:\n'
    printf '      - %s:/fake-card-sources.mjs:ro\n' "$repo/scripts/fake-card-sources.mjs"
    printf '    environment:\n      NODE_OPTIONS: --import=/fake-card-sources.mjs\n'
    if [ $# -gt 0 ]; then printf '      %s\n' "$@"; fi
  } > "$tmp/catalog.yaml"
}

echo "== Catalog update"
port=8767
data="$tmp/data-catalog"
synced='3 cards and 3 German card texts synced'
mkdir -p "$data"
sudo chown 1001:1001 "$data"
write_env "$port" "$data"
write_catalog_override
compose_catalog up -d --no-build
wait_for_login "$port"

compose_catalog exec -T app sync-catalog | tee "$tmp/sync.log"
grep -q "$synced" "$tmp/sync.log" || fail "sync-catalog did not report the synced cards"

echo "Two at once: one runs, the other is refused"
compose_catalog exec -T app sync-catalog > "$tmp/first.log" 2>&1 & first=$!
compose_catalog exec -T app sync-catalog > "$tmp/second.log" 2>&1 & second=$!
failures=0
wait "$first" || failures=$((failures + 1))
wait "$second" || failures=$((failures + 1))
cat "$tmp/first.log" "$tmp/second.log"
[ "$failures" = 1 ] || fail "$failures of two updates at once failed, expected 1"
grep -q 'already running' "$tmp/first.log" "$tmp/second.log" || fail "the second update does not say why"

echo "An update that was killed halfway does not block the next one"
compose_catalog exec -T app sync-catalog > "$tmp/killed.log" 2>&1 & killed=$!
sleep 3
compose_catalog kill app
if wait "$killed"; then fail "the update survived the kill"; fi
cat "$tmp/killed.log"
compose_catalog up -d --no-build
wait_for_login "$port"
compose_catalog exec -T app sync-catalog | tee "$tmp/sync.log"
grep -q "$synced" "$tmp/sync.log" || fail "no update after a killed one"

if compose_catalog logs --no-color app | grep -F '[catalog]'; then
  fail "the app updated the catalog by itself without NUXT_CATALOG_SYNC_TIME"
fi

echo "Card prices: refused while they are off"
if compose_catalog exec -T app sync-prices > "$tmp/prices.log" 2>&1; then fail "sync-prices ran without NUXT_CARD_PRICES_TIME"; fi
cat "$tmp/prices.log"
grep -q 'card prices are off' "$tmp/prices.log" || fail "sync-prices does not say why it was refused"

echo "At a set time, in the container's time zone"
compose_catalog down
# 16 to 75 seconds from now, so the app is up by then.
sync_time=$(TZ=Asia/Tokyo date -d '+75 seconds' +%H:%M)
# The price update is only switched on here: its time is hours away.
write_catalog_override "NUXT_CATALOG_SYNC_TIME: '$sync_time'" 'TZ: Asia/Tokyo' \
  "NUXT_CARD_PRICES_TIME: '$(TZ=Asia/Tokyo date -d '+6 hours' +%H:%M)'"
compose_catalog up -d --no-build
wait_for_login "$port"
compose_catalog logs --no-color app | grep -F "every day at $sync_time (Asia/Tokyo)" ||
  fail "the app does not announce the automatic update"
for _ in $(seq 1 120); do
  if compose_catalog logs --no-color app | grep -F "Automatic update finished: $synced"; then
    updated=true
    break
  fi
  sleep 1
done
[ "${updated:-}" = true ] || fail "no automatic update at $sync_time"

echo "Card prices by hand"
compose_catalog exec -T app sync-prices | tee "$tmp/prices.log"
grep -q 'Done: 3 prices of 2026-12-28 for 3 set codes' "$tmp/prices.log" || fail "sync-prices did not report the prices"
compose_catalog down

if [ -n "$save_image" ]; then
  docker save -o "$save_image" "$image"
  echo "Saved $image to $save_image"
fi

echo "Docker smoke test passed."

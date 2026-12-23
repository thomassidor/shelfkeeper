#!/usr/bin/env bash
# Does what the README's "Set it up" says, with Docker Compose and the image built here, in an empty
# folder: start, sign in over HTTPS with the code from the log, put a backup back, move to a new
# machine, go back to an earlier version. CI runs it on every pull request. The domain is localhost,
# for which Caddy makes a certificate of its own, so what isn't tried is a real domain with a public
# certificate.
#   docker build -t ghcr.io/thomassidor/shelfkeeper:latest . && scripts/setup-check.sh
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
cd "$dir"
export COMPOSE_PROJECT_NAME=shelfkeeper-setup-check
finish() {
  status=$?
  [ $status = 0 ] || docker compose logs --tail 60 || true
  docker compose down -v >/dev/null 2>&1 || true
  rm -rf "$dir"
  exit $status
}
trap finish EXIT
step() { printf '\n== %s\n' "$*"; }
fail() { echo "FAILED: $*"; exit 1; }

cp "$repo/compose.yaml" .
step "without a domain, Compose says what to write"
out=$(docker compose up -d 2>&1) && fail "it started without a domain"
grep -q 'SHELFKEEPER_DOMAIN=shelf.example.com' <<<"$out" || fail "$out"

step "start"
# a time zone where it is past 03:00, so today's backup is taken at the start
[ "$(date -u +%H)" -lt 4 ] && tz=Asia/Tokyo || tz=UTC
printf 'SHELFKEEPER_DOMAIN=localhost\nTZ=%s\n' "$tz" >.env
docker compose up -d
site() { curl -fsSk --retry 30 --retry-delay 1 --retry-all-errors --max-time 10 "$@"; }
is_new() { site https://localhost/api/auth/state; }
[ "$(is_new)" = '{"isNew":true}' ] || fail "a new installation should say so"

step "the log names the address and the code"
docker compose logs --no-log-prefix shelfkeeper | tee log.txt | grep -A12 'waits for its owner'
grep -q 'https://localhost' log.txt || fail "no address"
code=$(sed -n 's/.*Setup code: *//p' log.txt | tail -1)

step "wait for the first backup"
backup_there() { docker compose run --rm shelfkeeper node scripts/restore.ts | grep -o '^  [0-9-]*' | tail -1 | tr -d ' '; }
for _ in $(seq 20); do day=$(backup_there || true); [ -n "$day" ] && break; sleep 2; done
[ -n "$day" ] || fail "no backup"

step "sign in over HTTPS and become the admin"
post() { site -c jar -b jar -H 'content-type: application/json' -H 'origin: https://localhost' -d "$2" "https://localhost$1"; }
post /api/auth/setup "{\"code\":\"$code\"}" | grep '"mustChooseLogin":true'
post /api/auth/password '{"password":"correct horse","login":"anna@example.com"}' | grep '"login":"anna@example.com"'
grep -q 'TRUE.*sk_session' jar || fail "the session cookie isn't Secure"
[ "$(is_new)" = '{"isNew":false}' ] || fail "it should have an owner now"
site -b jar https://localhost/api/push | grep '"publicKey":"B'

step "a restart keeps the owner and makes no new code"
docker compose restart shelfkeeper
[ "$(is_new)" = '{"isNew":false}' ] || fail "the owner is gone"

step "an admin who forgot the password gets a new code"
docker compose exec -T shelfkeeper node scripts/setup-code.ts anna@example.com | grep 'Engangskode til anna@example.com: '

step "restore: refused while it runs, then put back"
docker compose run --rm shelfkeeper node scripts/restore.ts "$day" 2>&1 | tee out.txt && fail "restored a running app"
grep -q 'still running' out.txt
docker compose stop shelfkeeper
docker compose run --rm shelfkeeper node scripts/restore.ts "$day"
docker compose up -d
[ "$(is_new)" = '{"isNew":true}' ] || fail "the backup was from before there was an owner"

step "a new machine: the backups copied out, and into a new installation"
docker compose cp shelfkeeper:/data/backups ./shelfkeeper-backups
docker compose down -v
docker compose up -d
is_new >/dev/null
docker compose stop shelfkeeper
docker compose cp ./shelfkeeper-backups/. shelfkeeper:/data/backups
docker compose run --rm -u root shelfkeeper node scripts/restore.ts "$day"
docker compose up -d
is_new
[ "$(docker compose exec shelfkeeper sh -c 'find /data ! -user node | wc -l' | tr -d '\r')" = 0 ] || fail "files that aren't the app's"

step "a wrong setting, and a data folder Docker made as root, are explained"
docker run --rm -e TZ=Danmark ghcr.io/thomassidor/shelfkeeper:latest 2>&1 | tee out.txt || true
grep -q 'TZ must be a time zone' out.txt
docker run --rm -v "$dir/data:/data" ghcr.io/thomassidor/shelfkeeper:latest 2>&1 | tee out.txt || true
grep -q 'chown -R 1000:1000' out.txt
docker compose down -v

step "update from 0.11.0, and go back to it with a backup from before"
# 0.11.0 is the oldest version the README goes back to, and it can't list anything on a newer database
version() { sed -i "s|\(image: .*/shelfkeeper\):.*|\1:$1|" compose.yaml; }
version 0.11.0
docker compose up -d
is_new >/dev/null
day=''
for _ in $(seq 20); do day=$(backup_there || true); [ -n "$day" ] && break; sleep 2; done
[ -n "$day" ] || fail "no backup"
version latest
docker compose up -d
is_new >/dev/null
docker compose stop shelfkeeper
version 0.11.0
docker compose run --rm shelfkeeper node scripts/restore.ts "$day"
docker compose up -d
is_new >/dev/null
code=$(docker compose logs --no-log-prefix shelfkeeper | sed -n 's/.*Setup code: *//p' | tail -1)
rm jar
post /api/auth/setup "{\"code\":\"$code\"}" >/dev/null
post /api/auth/password '{"password":"correct horse","login":"anna@example.com"}' >/dev/null
site -b jar https://localhost/api/items | grep '"items":'
docker compose down -v

step "the app on its own (compose.example.yaml)"
cp "$repo/compose.example.yaml" compose.yaml
rm .env
docker compose up -d
site http://localhost:4323/api/auth/state
echo && echo "All of it works."

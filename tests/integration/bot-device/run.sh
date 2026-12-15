#!/usr/bin/env bash
# 在私有数据库和临时 HOME 中测试真实设备，仅使用本地模型。
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
suite=$PWD/tests/integration/bot-device
: "${OPENFOX_MLX_MODEL:?请设置本地 MLX 模型的绝对路径}"
for bin in opencode mlx_lm.server node python3 initdb pg_ctl createdb psql; do command -v "$bin" >/dev/null; done
[[ "$OPENFOX_MLX_MODEL" == /* && -d "$OPENFOX_MLX_MODEL" ]]
t=$(mktemp -d /tmp/openfox-bot.XXXXXXXX)
pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi; done
  wait 2>/dev/null || true
  if [[ -s "$t/data/postmaster.pid" ]]; then pg_ctl -D "$t/data" -m fast -w stop >/dev/null; fi
  rm -rf -- "$t"
}
trap cleanup EXIT
go build -o "$t/" ./cmd/openfox ./cmd/openfox-server
mkdir -p "$t/s" "$t/home/.config/opencode" "$t/device" "$t/storage" "$t/p1"
export HOME="$t/home" OPENFOX_HOME="$t/home/openfox"
unset PGSERVICE PGHOSTADDR PGUSER PGDATABASE PGPORT PGHOST PGPASSWORD
export PGHOST="$t/s" PGUSER=postgres PGDATABASE=bot_device PGPORT=5432
initdb -D "$t/data" -U postgres --auth=trust --no-locale --encoding=UTF8 \
  -c shared_memory_type=mmap -c dynamic_shared_memory_type=mmap >"$t/init.log"
pg_ctl -D "$t/data" -w start -l "$t/pg.log" -o "-k $PGHOST -c listen_addresses=''" >/dev/null
createdb bot_device
echo "user=postgres host=$PGHOST port=$PGPORT dbname=$PGDATABASE sslmode=disable" > "$t/dsn"
for f in db/migrations/[0-9]*.sql; do
  [[ $(basename "$f") < 000187 ]] && cp "$f" "$t/p1/"
done
migrate() { "$t/openfox-server" migrate --dir "$1" --database-url-file "$t/dsn" --apply > "$t/migrate.log"; }
migrate "$t/p1"
for f in tests/integration/db/fixture.sql tests/frontend/fixture.sql "$suite/p1.sql"; do
  psql -X -v ON_ERROR_STOP=1 -f "$f" >>"$t/fixture.log"
done
original() { psql -XqAt -v ON_ERROR_STOP=1 -c "SELECT a.id,a.assignee_id,a.version,a.created_at,t.id,t.config FROM openfox.automations a JOIN openfox.automation_triggers t ON t.automation_id=a.id WHERE a.assignee_kind='AGENT'"; }
before=$(original)
test -n "$before"
migrate db/migrations
test "$(original)" = "$before"
echo "P1→P2 $before"
read -r api model < <(python3 - <<'PY'
import socket
with socket.socket() as a, socket.socket() as b:
    for sock in (a,b):
        sock.bind(('127.0.0.1',0))
    print(a.getsockname()[1],b.getsockname()[1])
PY
)
cd "$t"
echo '{"provider":{"local":{"npm":"@ai-sdk/openai-compatible","name":"MLX","options":{"baseURL":"http://127.0.0.1:'"$model"'/v1","apiKey":"local"},"models":{"default_model":{"name":"Qwen","limit":{"context":32768,"output":2048}}}}},"enabled_providers":["local"],"model":"local/default_model","autoupdate":false}' > "$HOME/.config/opencode/opencode.json"
clean=(env -i PATH="$PATH" HOME="$HOME" TMPDIR=/tmp LANG=en_US.UTF-8 OPENFOX_HOME="$OPENFOX_HOME")
"${clean[@]}" HF_HUB_OFFLINE=1 HF_HOME="$t/cache" PYTHONDONTWRITEBYTECODE=1 mlx_lm.server \
  --model "$OPENFOX_MLX_MODEL" --port "$model" --host 127.0.0.1 --max-tokens 180 >model.log 2>&1 &
pids+=($!)
origin=http://127.0.0.1:$api
printf '%06d' "$(( $(od -An -N4 -tu4 /dev/urandom) % 900000+100000 ))" > code
"${clean[@]}" OPENFOX_ENV=development OPENFOX_SERVER_LISTEN=127.0.0.1:$api OPENFOX_SERVER_PUBLIC_URL="$origin" \
  OPENFOX_DATABASE_URL_FILE="$t/dsn" OPENFOX_STORAGE_ROOT="$t/storage" OPENFOX_AUTH_EMAIL_OTP_UNIVERSAL_CODE="$(cat code)" \
  ./openfox-server serve >server.log 2>&1 &
pids+=($!)
for url in "$origin/ready" "http://127.0.0.1:$model/v1/models"; do
  for i in {1..100}; do if curl -fsS "$url" >/dev/null 2>&1; then break; fi; sleep .3; done
  curl -fsS "$url" >/dev/null
done
node "$suite/check.mjs" "$origin" register
"${clean[@]}" ./openfox daemon run --config "$t/device/config.json" --socket "$t/s/daemon.sock" \
  --offer-poll-interval 1s --heartbeat-interval 3s >daemon.log 2>&1 &
pids+=($!)
node "$suite/check.mjs" "$origin" verify
test "$(original)" = "$before"
echo "校验通过，P1 规则及触发器在实测后仍保持原样。"

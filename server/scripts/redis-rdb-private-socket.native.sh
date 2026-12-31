#!/bin/sh
# Disposable fixture ONLY. Never supply an existing Redis endpoint/config.
set -eu
umask 077
[ "$#" -eq 3 ] || exit 2
server=$1 cli=$2 checker=$3
for bin in "$server" "$cli" "$checker"; do
  case "$bin" in /*) ;; *) exit 2;; esac
  [ -x "$bin" ] || exit 2
done
# Never inherit Redis auth, URI, or user configuration.
unset REDISCLI_AUTH REDISCLI_HISTFILE
# Refuse general host execution: exact Docker network-none has only loopback.
[ -r /proc/net/dev ] && [ "$(awk -F: 'NR>2 {gsub(/ /,"",$1); if ($1!="lo") n++} END {print n+0}' /proc/net/dev)" = 0 ] || exit 2
"$server" --version | grep -q 'Redis server v=7\.'
root=$(mktemp -d /tmp/ox-redis-rdb.XXXXXX)
srcpid='' dstpid=''
cleanup(){
  for pid in "$srcpid" "$dstpid"; do
    [ -z "$pid" ] || { kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; }
  done
  rm -rf "$root"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
mkdir "$root/source" "$root/destination"; chmod 700 "$root" "$root/source" "$root/destination"
admin=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
backup=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
# Passwords only in private synthetic ACL/config and child env, never argv.
for side in source destination; do
  cat > "$root/$side/acl" <<EOF
user default off
user admin on >$admin ~* &* +@all
user backup on >$backup -@all +ping +replconf +psync +sync
EOF
  cat > "$root/$side/redis.conf" <<EOF
port 0
tls-port 0
unixsocket $root/$side/redis.sock
unixsocketperm 700
protected-mode yes
aclfile $root/$side/acl
save ""
appendonly no
dir $root/$side
dbfilename dump.rdb
daemonize no
loglevel warning
repl-diskless-sync yes
repl-diskless-sync-delay 0
EOF
done
radmin(){ side=$1; shift; REDISCLI_AUTH="$admin" timeout 10 "$cli" -s "$root/$side/redis.sock" --user admin --raw "$@"; }
ready(){ side=$1; for attempt in $(seq 1 50); do
  if [ -S "$root/$side/redis.sock" ] && [ "$(radmin "$side" PING 2>/dev/null || :)" = PONG ]; then return; fi
  sleep .1
done; echo 'fixture readiness failed' >&2; exit 1; }
"$server" "$root/source/redis.conf" >"$root/source.log" 2>&1 & srcpid=$!
ready source
[ "$(radmin source CONFIG GET port | tail -n1)" = 0 ]
[ "$(radmin source CONFIG GET tls-port | tail -n1)" = 0 ]
[ "$(stat -c %a "$root/source/redis.sock")" = 700 ]
[ "$(radmin source SET fixture:message synthetic)" = OK ]
[ "$(radmin source RPUSH fixture:queue a b c)" = 3 ]
[ "$(radmin source HSET fixture:job status pending attempt 1)" = 2 ]
# Deliberately attempt plaintext TCP inside this isolated namespace.
if timeout 5 "$cli" -h 127.0.0.1 -p 6379 PING >"$root/tcp.log" 2>&1; then echo 'plaintext TCP unexpectedly succeeded' >&2; exit 1; fi
grep -qi 'connection refused' "$root/tcp.log"
# ACL cannot read ordinary key contents or mutate source.
REDISCLI_AUTH="$backup" timeout 5 "$cli" -s "$root/source/redis.sock" --user backup --raw GET fixture:message >"$root/denied" 2>&1 || :
grep -q NOPERM "$root/denied"
REDISCLI_AUTH="$backup" timeout 5 "$cli" -s "$root/source/redis.sock" --user backup --raw SET fixture:message corrupt >"$root/denied" 2>&1 || :
grep -q NOPERM "$root/denied"
# Unauthenticated export must not produce a validated RDB.
timeout 5 "$cli" -s "$root/source/redis.sock" --rdb - >"$root/denied.rdb" 2>"$root/denied.log" || :
if "$checker" "$root/denied.rdb" >/dev/null 2>&1; then echo 'unauthenticated export unexpectedly valid' >&2; exit 1; fi
# Exact byte stream: no stdout logging, no host/port fallback.
REDISCLI_AUTH="$backup" timeout 30 "$cli" -s "$root/source/redis.sock" --user backup --rdb - >"$root/destination/dump.rdb" 2>"$root/export.log"
"$checker" "$root/destination/dump.rdb" >"$root/check.log" 2>&1
[ "$(head -c5 "$root/destination/dump.rdb")" = REDIS ]
head -c 16 "$root/destination/dump.rdb" >"$root/truncated.rdb"
if "$checker" "$root/truncated.rdb" >/dev/null 2>&1; then echo 'truncated RDB unexpectedly valid' >&2; exit 1; fi
digest=$(sha256sum "$root/destination/dump.rdb" | cut -d' ' -f1)
# Restore only fresh destination, via private local socket and same isolated ACL.
"$server" "$root/destination/redis.conf" >"$root/destination.log" 2>&1 & dstpid=$!
ready destination
[ "$(radmin destination CONFIG GET port | tail -n1)" = 0 ]
[ "$(radmin destination CONFIG GET tls-port | tail -n1)" = 0 ]
[ "$(stat -c %a "$root/destination/redis.sock")" = 700 ]
[ "$(radmin destination DBSIZE)" = 3 ]
[ "$(radmin destination GET fixture:message)" = synthetic ]
[ "$(radmin destination LRANGE fixture:queue 0 -1)" = "$(printf 'a\nb\nc')" ]
[ "$(radmin destination HGET fixture:job status)" = pending ]
[ "$(radmin destination HGET fixture:job attempt)" = 1 ]
[ "$(sha256sum "$root/destination/dump.rdb" | cut -d' ' -f1)" = "$digest" ]
[ "$(radmin source GET fixture:message)" = synthetic ]
# Explicit wrong socket: --rdb cannot fall back to another endpoint.
if REDISCLI_AUTH="$backup" timeout 5 "$cli" -s "$root/missing.sock" --user backup --rdb - >"$root/missing.rdb" 2>"$root/missing.log"; then echo 'missing socket unexpectedly succeeded' >&2; exit 1; fi
[ ! -s "$root/missing.rdb" ]
printf '%s\n' '{"synthetic":true,"redis7":true,"privateSocket":true,"tcpDisabled":true,"plaintextTcpRefused":true,"truncatedRdbDenied":true,"restrictedAcl":true,"unauthenticatedExportDenied":true,"missingSocketDenied":true,"rdbValidated":true,"exactRestoreVerified":true,"sourceUnchanged":true}'

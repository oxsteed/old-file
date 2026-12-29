#!/usr/bin/env bash
# Launch a disposable acceptance runner in a new Linux network namespace.
# The caller supplies a local provisioning command that starts *all* fixture
# services inside that namespace using already-installed binaries and synthetic
# credentials only. No host networking, Docker socket, downloads, or live DSNs.
set -euo pipefail
if [[ "${1:-}" != --run-disposable || "${2:-}" != --uid || "${4:-}" != --gid || "${6:-}" != -- || $# -lt 7 ]]; then
  echo 'Refusing: use --run-disposable --uid <non-root fixture UID> --gid <fixture GID> -- <local fixture provisioner>' >&2; exit 2
fi
fixture_uid="$3"; fixture_gid="$5"; shift 6
[[ "$fixture_uid" =~ ^[1-9][0-9]*$ && "$fixture_gid" =~ ^[1-9][0-9]*$ ]] || exit 2
[[ "$(uname -s)" == Linux ]] || { echo 'Linux network namespace required; no fallback' >&2; exit 2; }
[[ "$EUID" -eq 0 ]] || { echo "Root required solely for isolated namespace setup on disposable Linux runner" >&2; exit 2; }
for binary in unshare ip mount python3 readlink setpriv; do command -v "$binary" >/dev/null || exit 2; done
outer_net="$(readlink /proc/self/ns/net)"
fixture_root="$(mktemp -d)"
trap 'rm -rf -- "$fixture_root"' EXIT
chmod 700 "$fixture_root"
chown "$fixture_uid:$fixture_gid" "$fixture_root"
# Do not propagate host environment (especially credentials/proxies).
# Fixture binaries must already be available on system PATH, or invoked by
# absolute path. All fixture keys/files live underneath this temporary root.
env -i PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin HOME="$fixture_root" TMPDIR="$fixture_root" \
  PRACTICE_OUTER_NET="$outer_net" PRACTICE_DISPOSABLE_ROOT="$fixture_root" \
  PRACTICE_FIXTURE_UID="$fixture_uid" PRACTICE_FIXTURE_GID="$fixture_gid" \
  unshare --mount --net --pid --fork --kill-child --mount-proc \
  bash --noprofile --norc -euo pipefail -c '
    [[ "$(readlink /proc/self/ns/net)" != "$PRACTICE_OUTER_NET" ]]
    mount --make-rprivate /
    # Ubuntu may symlink /etc/resolv.conf to the systemd stub under /run.
    # Resolve it before hiding /run; never write the host resolver or follow
    # a dangling symlink. Recreate only the exact target inside private tmpfs.
    resolver_target="$(readlink -f /etc/resolv.conf)"
    [[ "$resolver_target" == /* && -f "$resolver_target" ]]
    # On a fresh isolated Linux runner, hide standard host service sockets.
    # Do not mount any host Docker/SSH agent socket or credential directory.
    mount -t tmpfs -o mode=0755,size=8m tmpfs /run
    case "$resolver_target" in
      /run/*) mkdir -p "$(dirname "$resolver_target")"; touch "$resolver_target";;
      *) [[ -f "$resolver_target" ]];;
    esac
    ip link set lo up
    printf "%s\n" "127.0.0.1 localhost practice-db practice-app.test practice-handoff.test practice-store.test practice-redis practice-clamav" "::1 localhost" > "$PRACTICE_DISPOSABLE_ROOT/hosts"
    mount --bind "$PRACTICE_DISPOSABLE_ROOT/hosts" /etc/hosts
    # Hide host DNS, including cloud-internal resolver; no fallback if mount fails.
    printf "nameserver 127.0.0.1\noptions attempts:1 timeout:1\n" > "$PRACTICE_DISPOSABLE_ROOT/resolv.conf"
    mount --bind "$PRACTICE_DISPOSABLE_ROOT/resolv.conf" "$resolver_target"
    cmp -s "$PRACTICE_DISPOSABLE_ROOT/resolv.conf" /etc/resolv.conf
    [[ "$(ip -o link show | wc -l)" -eq 1 ]]
    [[ -z "$(ip -4 route show default)" && -z "$(ip -6 route show default)" ]]
    # Kernel proof, independent of app-level mocks. TEST-NET addresses never
    # resolve or contact actual providers. A route/connect success is failure.
    python3 - <<'PYTHON'
import errno
import socket
allowed = {errno.ENETUNREACH, errno.EHOSTUNREACH, errno.EACCES, errno.EPERM, errno.EAFNOSUPPORT}
for family, address in ((socket.AF_INET, ("192.0.2.1",443)), (socket.AF_INET6, ("2001:db8::1",443,0,0))):
    try:
        with socket.socket(family, socket.SOCK_STREAM) as sock:
            sock.settimeout(1)
            sock.connect(address)
    except OSError as error:
        if error.errno not in allowed:
            raise RuntimeError("kernel did not explicitly deny external route") from error
    else:
        raise RuntimeError("kernel allowed external TCP")
print("IPv4 and IPv6 external TCP denied by kernel")
PYTHON
    export PRACTICE_NO_EGRESS_NET="$(readlink /proc/self/ns/net)"
    export PRACTICE_NATIVE_DISPOSABLE=true
    unset PRACTICE_OUTER_NET
    # Drop root and all capabilities before PostgreSQL, app or Chromium start.
    exec setpriv --reuid "$PRACTICE_FIXTURE_UID" --regid "$PRACTICE_FIXTURE_GID" --clear-groups --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs "$@"
  ' practice-fixture "$@"

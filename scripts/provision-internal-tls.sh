#!/usr/bin/env bash
# Provision / rotate the private CA and leaf certificates for internal
# Postgres and Redis TLS (D-2451). Runbook: docs/postgres-redis-tls-runbook.md
#
# Usage:
#   scripts/provision-internal-tls.sh init   <out-dir> <postgres-host> <redis-host> [extra-san ...]
#   scripts/provision-internal-tls.sh rotate <out-dir> <postgres-host> <redis-host> [extra-san ...]
#   scripts/provision-internal-tls.sh check  <out-dir> <postgres-host> <redis-host>
#
# init   creates ca.crt/ca.key (5 years) and postgres.crt/.key,
#        redis.crt/.key (825 days) with exact DNS or IP SANs for the
#        given service hosts (bracketed IPv6 URI authorities accepted).
#        Refuses to overwrite an existing CA.
# rotate re-issues only the leaf certificates from the existing CA
#        (previous leaves kept as *.crt.prev / *.key.prev). CA rotation
#        itself is a runbook procedure: init a new CA in a new directory,
#        bundle old+new CA into DATABASE_SSL_CA/REDIS_SSL_CA, swap leaves,
#        then drop the old CA from the bundle.
# check  verifies both leaves against the CA, that each SAN covers its
#        host, and that nothing expires within 30 days.
#
# Newly issued keys use RSA-3072 for classical authentication strength.
# Existing RSA CAs can still issue rotated leaves; this is not PQ authentication.
# Private keys are written 0600. Never commit the output directory;
# ca.key stays offline with the operator (see runbook custody).
set -euo pipefail

CA_DAYS="${OXSTEED_TLS_CA_DAYS:-1825}"
LEAF_DAYS="${OXSTEED_TLS_LEAF_DAYS:-825}"
MIN_VALID_SECONDS=$((30 * 24 * 3600))

die() { echo "provision-internal-tls: $*" >&2; exit 1; }

command -v openssl >/dev/null 2>&1 || die "openssl is required"
command -v node >/dev/null 2>&1 || die "node is required for exact SAN verification"

mode="${1:-}"; out="${2:-}"; pg_host="${3:-}"; redis_host="${4:-}"
[ -n "$mode" ] && [ -n "$out" ] && [ -n "$pg_host" ] && [ -n "$redis_host" ] \
  || die "usage: $0 <init|rotate|check> <out-dir> <postgres-host> <redis-host> [extra-san ...]"
shift 4
# Validate every input before creating directories or signing keys. An IP
# authority needs an iPAddress SAN, not a DNS SAN containing digits. Avoid
# accidental SAN-list/subject injection and never issue a wildcard identity.
normalize_host() {
  node -e '
    const net = require("node:net");
    const raw = process.argv[1];
    let host = raw;
    if (raw.startsWith("[") || raw.endsWith("]")) {
      if (!raw.startsWith("[") || !raw.endsWith("]")) process.exit(1);
      host = raw.slice(1, -1);
      if (net.isIP(host) !== 6) process.exit(1);
    }
    if (host.includes("%")) process.exit(1);
    if (!net.isIP(host)) {
      // Keep conventional private Docker/service names (including
      // underscores), but not URL syntax, numeric shorthand or DNS wildcards.
      if (host.length > 253 || /^(?:[0-9.]+|0x[0-9a-f]+)$/i.test(host)
          || !host.split(".").every(label => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label))) process.exit(1);
    }
    process.stdout.write(host);
  ' -- "$1"
}

pg_host="$(normalize_host "$pg_host")" || die "invalid PostgreSQL host identity"
redis_host="$(normalize_host "$redis_host")" || die "invalid Redis host identity"
extra_sans=()
for raw_san in "$@"; do
  normalized="$(normalize_host "$raw_san")" || die "invalid additional SAN identity"
  extra_sans+=("$normalized")
done

san_entry() {
  node -e '
    const host = process.argv[1];
    process.stdout.write((require("node:net").isIP(host) ? "IP:" : "DNS:") + host);
  ' -- "$1"
}

san_list() {
  local host="$1" list san
  list="$(san_entry "$host")"
  for san in "${extra_sans[@]:-}"; do
    [ -n "$san" ] && list="${list},$(san_entry "$san")"
  done
  printf '%s' "$list"
}

issue_leaf() {
  local name="$1" host="$2"
  openssl req -newkey rsa:3072 -nodes \
    -keyout "$out/$name.key.new" -out "$out/$name.csr" \
    -subj "/CN=${host}" >/dev/null 2>&1
  openssl x509 -req -in "$out/$name.csr" \
    -CA "$out/ca.crt" -CAkey "$out/ca.key" -CAcreateserial \
    -days "$LEAF_DAYS" -sha256 \
    -extfile <(printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\n' "$(san_list "$host")") \
    -out "$out/$name.crt.new" >/dev/null 2>&1
  rm -f "$out/$name.csr"
  chmod 600 "$out/$name.key.new"
  chmod 644 "$out/$name.crt.new"
  if [ -f "$out/$name.crt" ]; then
    cp "$out/$name.crt" "$out/$name.crt.prev"
    cp "$out/$name.key" "$out/$name.key.prev"
    chmod 600 "$out/$name.key.prev"
  fi
  mv "$out/$name.crt.new" "$out/$name.crt"
  mv "$out/$name.key.new" "$out/$name.key"
  echo "issued $name.crt for ${host} (SAN: $(san_list "$host"), ${LEAF_DAYS} days)"
}

check_one() {
  local name="$1" host="$2"
  [ -f "$out/$name.crt" ] || die "$out/$name.crt missing"
  openssl verify -CAfile "$out/ca.crt" "$out/$name.crt" >/dev/null \
    || die "$name.crt does not verify against ca.crt"
  openssl x509 -in "$out/$name.crt" -noout -checkend "$MIN_VALID_SECONDS" >/dev/null \
    || die "$name.crt expires within 30 days; rotate"
  # Match the exact SAN (never CN fallback or a wildcard). OpenSSL -ext
  # is unavailable on macOS LibreSSL; substring matches also confuse
  # postgres with postgres-evil. Node's X509 parser is portable.
  node -e '
    const { X509Certificate } = require("node:crypto");
    const fs = require("node:fs");
    const net = require("node:net");
    const cert = new X509Certificate(fs.readFileSync(process.argv[1]));
    const host = process.argv[2];
    const match = net.isIP(host)
      ? cert.checkIP(host)
      : cert.checkHost(host, { subject: "never", wildcards: false });
    if (!match) process.exitCode = 1;
  ' "$out/$name.crt" "$host" || die "$name.crt SAN does not cover ${host}"
  echo "ok $name.crt covers ${host}, $(openssl x509 -in "$out/$name.crt" -noout -enddate)"
}

case "$mode" in
  init)
    mkdir -p "$out"
    [ ! -f "$out/ca.crt" ] || die "$out/ca.crt already exists; use rotate for leaves, or a new directory for a new CA"
    openssl req -x509 -newkey rsa:3072 -nodes \
      -keyout "$out/ca.key" -out "$out/ca.crt" \
      -days "$CA_DAYS" -sha256 -subj "/CN=OxSteed Internal CA" \
      -addext "basicConstraints=critical,CA:TRUE" \
      -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1
    chmod 600 "$out/ca.key"
    chmod 644 "$out/ca.crt"
    echo "issued ca.crt (${CA_DAYS} days); ca.key stays offline, never commit it"
    issue_leaf postgres "$pg_host"
    issue_leaf redis "$redis_host"
    ;;
  rotate)
    [ -f "$out/ca.crt" ] && [ -f "$out/ca.key" ] || die "$out must contain ca.crt and ca.key (run init first)"
    issue_leaf postgres "$pg_host"
    issue_leaf redis "$redis_host"
    ;;
  check)
    [ -f "$out/ca.crt" ] || die "$out/ca.crt missing"
    openssl x509 -in "$out/ca.crt" -noout -checkend "$MIN_VALID_SECONDS" >/dev/null \
      || die "ca.crt expires within 30 days; start CA rotation (runbook)"
    echo "ok ca.crt, $(openssl x509 -in "$out/ca.crt" -noout -enddate)"
    check_one postgres "$pg_host"
    check_one redis "$redis_host"
    ;;
  *) die "unknown mode: $mode (init|rotate|check)" ;;
esac

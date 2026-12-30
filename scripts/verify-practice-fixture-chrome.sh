#!/usr/bin/env bash
# Read-only verification on the disposable hosted Ubuntu runner. No package
# downloads, sysctl changes, profile edits, permission repair or privilege
# escalation. Chrome's distribution profile attaches to this exact ELF path.
set -euo pipefail
chrome=/opt/google/chrome/chrome
[[ "$(uname -s)" == Linux && "$(uname -m)" == x86_64 ]] || { echo 'Hosted Linux x86_64 fixture required'; exit 1; }
[[ "$(dpkg-query -W -f='${db:Status-Status}' google-chrome-stable)" == installed ]] || { echo 'Installed stable Chrome package required'; exit 1; }
[[ "$(dpkg-query -S "$chrome")" == "google-chrome-stable: $chrome" ]] || { echo 'Chrome package ownership mismatch'; exit 1; }
[[ "$(readlink -f "$chrome")" == "$chrome" && -f "$chrome" && -x "$chrome" ]] || { echo 'Canonical stable Chrome executable required'; exit 1; }
for entry in /opt /opt/google /opt/google/chrome "$chrome"; do
  mode="$(stat -c '%a' "$entry")" || exit 1
  [[ "$(stat -c '%u' "$entry")" == 0 && "$mode" =~ ^[0-7]{3,4}$ ]] || { printf 'Stable Chrome path ownership is unsafe: %s\n' "$entry"; exit 1; }
  (( (8#$mode & 0022) == 0 )) && [[ ! -w "$entry" ]] || { printf 'Stable Chrome path is writable by the fixture user: %s\n' "$entry"; exit 1; }
done
# Do not use an arbitrary launcher or downloaded Chrome-for-Testing binary.
# The packaged stable executable is activated only by the existing no-egress
# wrapper as a non-root child; the real sandboxed launch remains decisive.
echo 'Packaged immutable stable Chrome executable verified for sandboxed fixture launch.'

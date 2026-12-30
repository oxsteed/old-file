#!/usr/bin/env bash
# Only the disposable hosted GitHub runner, before candidate dependency hooks.
# No host sandbox policy edits, globally trusted keys or fallback. Only the
# fixed canonical Chrome directory ancestors lose group/other write bits.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "$(uname -s)" == Linux && "$(uname -m)" == x86_64 ]] || { echo 'Disposable hosted Linux fixture required'; exit 1; }
[[ "$EUID" -ne 0 ]] || { echo 'Run as the unprivileged hosted fixture user'; exit 1; }
for command in curl gpg apt-get apt-cache sudo; do command -v "$command" >/dev/null; done
# Hosted runs proved each of /opt and /opt/google writable despite signed
# package installation. Tighten the *complete fixed canonical directory
# chain*, parent first, before reinstall, dependency hooks or browser launch.
# Never operate on executable files, accept supplied paths, recurse, follow
# a symlink, chown, add mode bits, or change AppArmor/kernel policy.
for chrome_dir in /opt /opt/google /opt/google/chrome; do
  [[ -d "$chrome_dir" && ! -L "$chrome_dir" && "$(readlink -f "$chrome_dir")" == "$chrome_dir" && "$(stat -c '%u' "$chrome_dir")" == 0 ]] || { echo 'Canonical root-owned Chrome directory required'; exit 1; }
  mode_before="$(stat -c '%a' "$chrome_dir")"
  [[ "$mode_before" =~ ^[0-7]{3,4}$ ]] || { echo 'Unexpected Chrome directory permissions'; exit 1; }
  mode_expected=$((8#$mode_before & ~0022))
  if (( (8#$mode_before & 0022) != 0 )); then
    sudo chmod go-w -- "$chrome_dir"
  fi
  mode_after="$(stat -c '%a' "$chrome_dir")"
  [[ "$mode_after" =~ ^[0-7]{3,4}$ && -d "$chrome_dir" && ! -L "$chrome_dir" && "$(readlink -f "$chrome_dir")" == "$chrome_dir" && "$(stat -c '%u' "$chrome_dir")" == 0 ]] || { echo 'Canonical Chrome directory ownership changed'; exit 1; }
  (( 8#$mode_after == mode_expected )) && [[ ! -w "$chrome_dir" ]] || { echo 'Restricted Chrome directory mode verification failed'; exit 1; }
  printf 'Disposable canonical Chrome directory %s permissions verified: %s -> %s (only group/other write bits removed).\n' "$chrome_dir" "$mode_before" "$mode_after"
done

root="$(mktemp -d)"
keyring=/etc/apt/keyrings/oxsteed-practice-google-chrome.gpg
source=/etc/apt/sources.list.d/oxsteed-practice-google-chrome.list
[[ ! -e "$keyring" && ! -L "$keyring" && ! -e "$source" && ! -L "$source" ]] || { rm -rf -- "$root"; echo 'Dedicated source already exists; refusing to overwrite'; exit 1; }
cleanup() { sudo rm -f -- "$source" "$keyring"; rm -rf -- "$root"; }
trap cleanup EXIT
chmod 700 "$root"
mkdir -m 700 "$root/gnupg"
primary=EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796
# Official primary fingerprint pinned from google.com/linuxrepositories/.
curl --proto '=https' --tlsv1.2 --fail --silent --show-error \
  https://dl.google.com/linux/linux_signing_key.pub -o "$root/google.asc" || { echo 'Official Chrome signing key retrieval failed'; exit 1; }
gpg --homedir "$root/gnupg" --batch --import "$root/google.asc" >/dev/null 2>&1 || { echo 'Chrome signing key import failed'; exit 1; }
actual="$(gpg --homedir "$root/gnupg" --batch --with-colons --fingerprint "$primary" | awk -F: '$1=="pub" {pub=1;next} pub&&$1=="fpr"{print $10;pub=0}')"
[[ "$actual" == "$primary" ]] || { echo 'Chrome signing key primary fingerprint mismatch'; exit 1; }
gpg --homedir "$root/gnupg" --batch --export "$primary" > "$root/google.gpg"
[[ -s "$root/google.gpg" ]]
## Install a scoped keyring, never apt-key or an /etc/apt/trusted.gpg.d key.
sudo install -d -m 0755 /etc/apt/keyrings
sudo install -o root -g root -m 0644 "$root/google.gpg" "$keyring"
printf 'deb [arch=amd64 signed-by=%s] https://dl.google.com/linux/chrome/deb/ stable main\n' "$keyring" > "$root/chrome.list"
sudo install -o root -g root -m 0644 "$root/chrome.list" "$source"
flags=(-o Acquire::AllowInsecureRepositories=false -o Acquire::AllowDowngradeToInsecureRepositories=false -o APT::Get::AllowUnauthenticated=false
  -o "Dir::Etc::sourcelist=$source" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0)
# Scoped configuration ignores all other source-list entries; the dedicated
# source and keyring are removed after package verification on this runner.
sudo apt-get "${flags[@]}" update || { echo 'Official signed Chrome repository update failed'; exit 1; }
version="$(apt-cache "${flags[@]}" policy google-chrome-stable | awk '$1=="Candidate:" {print $2}')"
[[ "$version" =~ ^[0-9][0-9A-Za-z.+:~-]*$ ]] || { echo 'Official Chrome signed-index candidate unavailable'; exit 1; }
# Pin candidate and verify its official source independently of signature check.
plan="$(sudo apt-get "${flags[@]}" --print-uris --download-only --reinstall install -y --no-install-recommends "google-chrome-stable=$version")" || { echo 'Chrome package download plan failed'; exit 1; }
printf '%s\n' "$plan" | grep -Eq "^'https://dl\.google\.com/linux/chrome/deb/pool/main/g/google-chrome-stable/[^' ]+\.deb' " || { echo 'Official HTTPS Chrome package download plan absent'; exit 1; }
sudo DEBIAN_FRONTEND=noninteractive apt-get "${flags[@]}" install -y --no-install-recommends --reinstall "google-chrome-stable=$version" || { echo 'Authenticated stable Chrome package reinstall failed'; exit 1; }
bash scripts/verify-practice-fixture-chrome.sh

#!/usr/bin/env bash
# Only the existing private registry writer's short-lived token arrives on stdin.
set -Eeuo pipefail
set +x
umask 077
sha="${1:?source sha}";image="${2:?exact local image id}";fp="${3:?config fingerprint}"
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$image" =~ ^sha256:[a-f0-9]{64}$ && "$fp" =~ ^[a-f0-9]{64}$ ]]
tag="oxsteed-auto-combined:sha-$sha-config-${fp:0:12}"
host=us-central1-docker.pkg.dev
repo="$host/oxsteed-build-trial/oxsteed-verified-images/combined"
dest="$repo:sha-$sha-config-${fp:0:12}"
[[ "$(sudo -n docker image inspect "$tag" --format '{{.Id}}')" == "$image" ]]
[[ "$(sudo -n docker image inspect "$tag" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" == "$sha" ]]
cfg=$(mktemp -d /tmp/oxsteed-auto-registry-writer.XXXXXXXX)
log=$(mktemp /tmp/oxsteed-auto-registry-push.XXXXXXXX)
cleanup(){ sudo -n docker --config "$cfg" logout "$host" >/dev/null 2>&1||true; sudo -n rm -f "$cfg/config.json";rmdir "$cfg" 2>/dev/null||true;rm -f "$log"; }
trap cleanup EXIT
sudo -n docker --config "$cfg" login -u oauth2accesstoken --password-stdin "$host" >/dev/null 2>&1
sudo -n docker tag "$tag" "$dest"
sudo -n docker --config "$cfg" push "$dest" > "$log" 2>&1
digest=$(grep -oE 'digest: sha256:[a-f0-9]{64}' "$log" | tail -1 | cut -d' ' -f2)
[[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]
ref="$repo@$digest"
[[ "$(sudo -n docker image inspect "$dest" --format '{{json .RepoDigests}}')" == *"$ref"* ]]
printf '{"registryRef":"%s","digest":"%s","imageId":"%s"}\n' "$ref" "$digest" "$image"

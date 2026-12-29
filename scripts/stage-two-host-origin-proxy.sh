#!/usr/bin/env bash
# Controlled first-stage proxy install. Does not edit Cloudflare ingress,
# change existing serving containers, hand off workers, deploy a new app or
# publish a public port. Old endpoint remains available for rollback.
set -Eeuo pipefail
umask 077
origin="${1:?cloud or mac}";image="${2:?exact verified ARM64 config ID}"
[[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]]
if [[ "$origin" == mac ]];then
 D=(docker --context colima);net=ox-mac-secondary-591-net;target=ox-mac-secondary-wms-acl-web;name=ox-mac-release-routing-edge;vol=ox-mac-release-routing;ports=(-p 127.0.0.1:55247:5000)
elif [[ "$origin" == cloud ]];then
 D=(sudo -n docker);net=ox-prod-591-net;target=ox-prod-wms-acl-web;name=ox-prod-release-routing-edge;vol=ox-prod-release-routing;ports=()
else exit 1;fi
test "$("${D[@]}" image inspect "$image" --format '{{.Architecture}}')" = arm64
test "$("${D[@]}" inspect "$target" --format '{{.State.Running}}')" = true
test "$("${D[@]}" inspect "$target" --format '{{.Image}}')" = "$image"
if "${D[@]}" container inspect "$name" >/dev/null 2>&1||"${D[@]}" volume inspect "$vol" >/dev/null 2>&1;then echo 'Existing routing resource requires reconciliation';exit 1;fi
created_vol=0;created_container=0;ok=0
cleanup(){ if [[ "$ok" == 1 ]];then return;fi
 if [[ "$created_container" == 1 ]];then "${D[@]}" rm -f "$name" >/dev/null 2>&1||true;fi
 if [[ "$created_vol" == 1 ]];then "${D[@]}" volume rm "$vol" >/dev/null 2>&1||true;fi; }
trap cleanup EXIT
"${D[@]}" volume create "$vol" >/dev/null;created_vol=1
base=(--pull never --read-only --cap-drop ALL --security-opt no-new-privileges --memory 96m --cpus .2 --pids-limit 32 --no-healthcheck --entrypoint node)
cat "$(dirname "$0")/two-host-origin-proxy.cjs" | "${D[@]}" run --rm -i "${base[@]}" --user 0:0 --network none -v "$vol:/routing" "$image" -e 'const fs=require("fs");fs.writeFileSync("/routing/proxy.cjs",fs.readFileSync(0),{mode:0o644});fs.writeFileSync("/routing/target",process.argv[1]+"\n",{mode:0o644});fs.chmodSync("/routing/target",0o644);fs.chmodSync("/routing/proxy.cjs",0o644);' "$target"
"${D[@]}" run -d --name "$name" --restart no "${base[@]}" --user 1000:1000 --network "$net" ${ports[@]+"${ports[@]}"} -v "$vol:/routing:ro" --label com.oxsteed.release.routing=true --label traefik.enable=false "$image" /routing/proxy.cjs serve "$origin" /routing/target >/dev/null
created_container=1
if [[ "$origin" == cloud ]];then
 # Tunnel is deliberately isolated from the authoritative DB network. Attach
 # only the TCP routing edge to the exact existing cloudflared edge network,
 # after verifying the current web joins both and the tunnel joins edge.
 test "$("${D[@]}" inspect ox-prod-591-cloudflared --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}')" = ox-prod-591-edge
 test "$("${D[@]}" inspect "$target" --format '{{if index .NetworkSettings.Networks "ox-prod-591-edge"}}yes{{end}}')" = yes
 "${D[@]}" network connect ox-prod-591-edge "$name"
 # A container on the tunnel-side network must resolve and reach the proxy
 # without relying on the proxy's own private loopback.
 "${D[@]}" run --rm "${base[@]}" --network ox-prod-591-edge "$image" -e 'fetch("http://ox-prod-release-routing-edge:5000/ready",{headers:{Host:"oxsteed.com"}}).then(async r=>{const d=await r.json();if(!r.ok||d.status!=="ready"||d.releaseMetadata.imageDigest!==process.argv[1])process.exit(1);}).catch(()=>process.exit(1))' "$image"
fi
# Probe through the new proxy from its own private loopback; exact current
# release (not a synthetic response), no customer data.
probe(){ "${D[@]}" exec "$name" node -e 'fetch("http://127.0.0.1:5000/ready",{headers:{Host:"oxsteed.com"}}).then(async r=>{let j=await r.json();if(!r.ok||j.status!=="ready"||j.releaseMetadata.imageDigest!==process.argv[1]||j.checks.workers.mode!=="delegated"||!j.checks.migrations.ok)process.exit(1);}).catch(()=>process.exit(1))' "$image"; }
for i in $(seq 1 20);do if probe;then break;fi;sleep 1;done
probe
if [[ "$origin" == cloud ]];then test "$("${D[@]}" inspect "$name" --format '{{len .HostConfig.PortBindings}}')" = 0
else curl -fsS --max-time 8 http://127.0.0.1:55247/ready | python3 -c 'import json,sys;d=json.load(sys.stdin);assert d["status"]=="ready" and d["releaseMetadata"]["imageDigest"]==sys.argv[1]' "$image";fi
ok=1
echo "$origin stable private routing edge staged and exact current release verified; live tunnel unchanged"

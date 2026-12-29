#!/usr/bin/env bash
# Disposable transport test; no production credentials, mounts, routes or ports.
set -Eeuo pipefail
umask 077
origin="${1:?cloud or mac}"
image="${2:?exact image configuration ID required}"
[[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]]
[[ "$origin" == cloud || "$origin" == mac ]]
if [[ "$origin" == mac ]];then D=(docker --context colima);prefix=ox-mac-release;else D=(sudo -n docker);prefix=ox-prod-release;fi
[[ "$("${D[@]}" image inspect "$image" --format '{{.Architecture}}')" == arm64 ]]
net=ox-two-host-proxy-fixture-net
vol=ox-two-host-proxy-fixture-volume
one=$prefix-111111111111-web;two=$prefix-222222222222-web;proxy=ox-two-host-proxy-fixture
for n in "$one" "$two" "$proxy";do if "${D[@]}" container inspect "$n" >/dev/null 2>&1;then echo 'Fixture name already in use';exit 1;fi;done
if "${D[@]}" network inspect "$net" >/dev/null 2>&1 || "${D[@]}" volume inspect "$vol" >/dev/null 2>&1;then echo 'Fixture resources already exist';exit 1;fi
created_net=0;created_vol=0;created=()
cleanup(){ for n in "${created[@]:-}";do [[ -n "$n" ]] || continue; "${D[@]}" rm -f "$n" >/dev/null 2>&1 || true;done
 if [[ "$created_vol" == 1 ]];then "${D[@]}" volume rm "$vol" >/dev/null 2>&1 || true;fi
 if [[ "$created_net" == 1 ]];then "${D[@]}" network rm "$net" >/dev/null 2>&1 || true;fi; }
trap cleanup EXIT
"${D[@]}" network create --internal "$net" >/dev/null;created_net=1
"${D[@]}" volume create "$vol" >/dev/null;created_vol=1
base=(--pull never --read-only --cap-drop ALL --security-opt no-new-privileges --memory 96m --cpus .2 --pids-limit 32 --no-healthcheck --entrypoint node)
# Fixture utility populates only the disposable volume.
cat "$(dirname "$0")/two-host-origin-proxy.cjs" | "${D[@]}" run --rm -i "${base[@]}" --user 0:0 --network none -v "$vol:/fixture" "$image" -e 'const fs=require("fs");fs.writeFileSync("/fixture/proxy.cjs",fs.readFileSync(0));fs.writeFileSync("/fixture/target",process.argv[1]+"\n",{mode:0o644});' "$one"
for spec in "$one:one" "$two:two";do
 n=${spec%:*};reply=${spec#*:}
 "${D[@]}" run -d --name "$n" "${base[@]}" --network "$net" "$image" -e 'const http=require("http");http.createServer((req,res)=>{res.end(process.argv[1]);}).listen(5000,"0.0.0.0");' "$reply" >/dev/null
 created+=("$n")
done
"${D[@]}" run -d --name "$proxy" "${base[@]}" --network "$net" -v "$vol:/fixture:ro" "$image" /fixture/proxy.cjs serve "$origin" /fixture/target >/dev/null
created+=("$proxy")
[[ "$("${D[@]}" network inspect "$net" --format '{{.Internal}}')" == true ]]
for n in "${created[@]}"; do [[ "$("${D[@]}" inspect "$n" --format '{{len .HostConfig.PortBindings}}')" == 0 ]]; done
probe(){ "${D[@]}" exec "$proxy" node -e 'fetch("http://127.0.0.1:5000/").then(async r=>{if(!r.ok||await r.text()!==process.argv[1])process.exit(1);}).catch(()=>process.exit(1))' "$1"; }
for i in $(seq 1 30);do if probe one;then break;fi;sleep 1;done
probe one
switch(){ "${D[@]}" run --rm "${base[@]}" --user 0:0 --network none -v "$vol:/fixture" "$image" /fixture/proxy.cjs switch "$origin" /fixture/target "$1" "$2" >/dev/null; }
switch "$one" "$two";probe two
if switch "$one" "$two" 2>/dev/null;then echo 'Stale switch unexpectedly passed';exit 1;fi
probe two
switch "$two" "$one";probe one
echo "Isolated $origin Docker proxy forward switch, stale rollback fence and exact rollback passed"

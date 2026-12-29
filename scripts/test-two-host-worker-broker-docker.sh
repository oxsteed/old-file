#!/usr/bin/env bash
# Rehearse dynamic worker admission using disposable network/readiness fixtures.
set -Eeuo pipefail
umask 077
image="${1:?exact image config ID required}"
[[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]]
D=(sudo -n docker)
net=ox-two-host-broker-fixture-net
one=ox-prod-release-333333333333-worker
two=ox-prod-release-444444444444-worker
other=ox-prod-release-555555555555-worker
for n in "$one" "$two" "$other";do
 if "${D[@]}" inspect "$n" >/dev/null 2>&1;then exit 1;fi
done
if "${D[@]}" network inspect "$net" >/dev/null 2>&1;then exit 1;fi
[[ "$("${D[@]}" image inspect "$image" --format '{{.Architecture}}')" = arm64 ]]
dir=$(mktemp -d)
pid=;created=();created_net=0
cleanup(){
 if [[ -n "$pid" ]];then sudo -n kill "$pid" 2>/dev/null || true;fi
 for n in "${created[@]:-}";do [[ -n "$n" ]] || continue; "${D[@]}" rm -f "$n" >/dev/null 2>&1 || true;done
 if [[ "$created_net" == 1 ]];then "${D[@]}" network rm "$net" >/dev/null 2>&1 || true;fi
 rm -rf "$dir"
}
trap cleanup EXIT
"${D[@]}" network create --internal "$net" >/dev/null;created_net=1
for n in "$one" "$two" "$other";do
 "${D[@]}" run -d --name "$n" --pull never --read-only --tmpfs /tmp:rw,noexec,nosuid,size=1m --user 0:0 --cap-drop ALL --security-opt no-new-privileges --memory 96m --cpus .15 --pids-limit 32 --no-healthcheck --network "$net" --entrypoint node "$image" -e 'const fs=require("fs"),http=require("http");fs.writeFileSync("/tmp/mode","combined");http.createServer((req,res)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify({status:"ready",checks:{workers:{mode:fs.readFileSync("/tmp/mode","utf8"),ok:true}},fixture:process.argv[1]}))}).listen(5000,"0.0.0.0")' "$n" >/dev/null
 created+=("$n")
done
[[ "$("${D[@]}" network inspect "$net" --format '{{.Internal}}')" == true ]]
for n in "${created[@]}";do [[ "$("${D[@]}" inspect "$n" --format '{{len .HostConfig.PortBindings}}')" == 0 ]];done
cp "$(dirname "$0")/two-host-worker-targets.py" "$(dirname "$0")/two-host-private-data-proxy.py" "$dir/"
cat >"$dir/test.py" <<'PY'
import importlib.util,json,os,pathlib,subprocess,sys,time,threading,urllib.request
p=pathlib.Path(__file__).with_name("two-host-private-data-proxy.py")
s=importlib.util.spec_from_file_location("proxy",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
one,two,other,net=sys.argv[1:]
ips=m.resolve({one,two},network=net)
assert set(ips)=={one,two},ips.keys()
for _ in range(30):
 try:
  if all(m.worker_ready(a) for a in ips.values()):break
 except Exception:pass
 time.sleep(1)
else:raise AssertionError("fixture not ready")
assert m.select_worker(ips,(one,two)) is None
assert m.select_worker(ips,(one,))==ips[one]
subprocess.run(["docker","exec",two,"sh","-c","printf combined-standby >/tmp/mode"],check=True)
assert m.select_worker(ips,(one,two))==ips[one]
subprocess.run(["docker","exec",two,"sh","-c","printf combined >/tmp/mode"],check=True)
subprocess.run(["docker","exec",one,"sh","-c","printf combined-standby >/tmp/mode"],check=True)
assert m.select_worker(ips,(one,two))==ips[two]
assert m.select_worker(ips,(one,)) is None
subprocess.run(["docker","exec",one,"sh","-c","printf combined >/tmp/mode"],check=True)
assert m.select_worker(ips,(one,two)) is None
assert m.select_worker(ips,(two,))==ips[two]
assert m.select_worker(ips,()) is None
# Now exercise the actual TCP listener, isolated from production ports.
fixture_port=55216
file=pathlib.Path(__file__).with_name("fixture-admission.json")
def set_admit(current,candidate):
    file.write_text(json.dumps({"version":1,"current":current,"candidate":candidate}))
    file.chmod(0o600)
orig_admit=m.admitted;orig_resolve=m.resolve
m.admitted=lambda:orig_admit(file)
m.resolve=lambda names:orig_resolve(names,network=net)
set_admit(one,two)
threading.Thread(target=m.serve,args=({fixture_port:(None,5000)},),daemon=True).start()
def probe(want):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{fixture_port}/ready",timeout=3) as r:
            value=json.load(r)["fixture"]
    except Exception:
        value=None
    assert value==want,(value,want)
for _ in range(10):
    time.sleep(1)
    try:probe(None);break
    except AssertionError:pass
probe(None)
set_admit(one,None)
for _ in range(10):
    time.sleep(1)
    try:probe(one);break
    except AssertionError:pass
else:raise AssertionError("fixture listener never selected current")
set_admit(two,None)
for _ in range(10):
    time.sleep(1)
    try:probe(two);break
    except AssertionError:pass
else:raise AssertionError("fixture listener never selected replacement")
file.chmod(0o644)
probe(None)
print("Native private Docker worker broker: duplicate combined denied, standby excluded, exact handoff and rejected removed worker verified")
PY
sudo -n python3 -B "$dir/test.py" "$one" "$two" "$other" "$net"

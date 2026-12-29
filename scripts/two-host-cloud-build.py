#!/usr/bin/env python3
"""Trusted host build operation; never pass runtime credentials into a build."""
import argparse, hashlib, json, os, pathlib, re, shutil, signal, subprocess, time, tarfile
KEYS=("VITE_SENTRY_DSN","VITE_SENTRY_SEND_DEFAULT_PII","VITE_AWS_LOCATION_API_KEY","VITE_AWS_LOCATION_REGION","VITE_GIPHY_API_KEY")
EXPECTED_CONFIG="e9df5aac7faec8ae64ec377eb152fff7365cdcaddb86727191fcc114202d6a09"
SHA=re.compile(r"[a-f0-9]{40}\Z")
HASH=re.compile(r"[a-f0-9]{64}\Z")
SECRET_KEYS={"DATABASE_URL","REDIS_URL","JWT_SECRET","ENCRYPTION_KEY","OXSTEED_KEK","OXSTEED_DEK_KEYRING","OXSTEED_BLIND_INDEX_KEY","STRIPE_SECRET_KEY","AWS_SECRET_ACCESS_KEY","SIGNED_URL_SECRET","WMS_OPERATOR_DATABASE_URL","WMS_CLIENT_DATABASE_URL"}
def config(path):
    result={}
    for line in path.read_text().splitlines():
        k,sep,v=line.partition("=")
        if not sep or not k:raise ValueError("invalid runtime config")
        if k in KEYS:
            if k in result:raise ValueError("duplicate public config")
            result[k]=v
    if set(result)!=set(KEYS):raise ValueError("incomplete public config")
    fp=hashlib.sha256(json.dumps(result,sort_keys=True,separators=(",",":")).encode()).hexdigest()
    if fp!=EXPECTED_CONFIG:raise ValueError("browser public configuration changed; explicit review required")
    return result,fp
def ready():
    try:
        r=subprocess.run(["curl","-fsS","--max-time","8","https://oxsteed.com/ready"],capture_output=True,timeout=10,check=True)
        return json.loads(r.stdout).get("status")=="ready"
    except Exception:return False
def main():
    parser=argparse.ArgumentParser();parser.add_argument("--probe",action="store_true");parser.add_argument("--sha");parser.add_argument("--tree");parser.add_argument("--archive-sha256");parser.add_argument("--stage")
    args=parser.parse_args()
    if os.geteuid()!=0:raise ValueError("trusted host root execution required")
    os.umask(0o077)
    cfg,fp=config(pathlib.Path("/var/lib/oxsteed-prod-591/app.env"))
    free=shutil.disk_usage("/var/lib/oxsteed-prod-591").free
    available=int(next(x.split()[1] for x in pathlib.Path("/proc/meminfo").read_text().splitlines() if x.startswith("MemAvailable:")))*1024
    if free<4*1024**3 or available<2*1024**3:raise ValueError("insufficient build headroom; no changes")
    if not ready():raise ValueError("public readiness unavailable; no build")
    if args.probe:
        print(json.dumps({"status":"build_preflight_ready","publicConfigFingerprint":fp,"freeGiB":round(free/1024**3,2),"availableGiB":round(available/1024**3,2)}));return
    sha,tree,arc_hash=args.sha,args.tree,args.archive_sha256
    if not SHA.fullmatch(sha or "") or not SHA.fullmatch(tree or "") or not HASH.fullmatch(arc_hash or ""):raise ValueError("invalid source identity")
    stage=pathlib.Path(args.stage or "").resolve()
    if stage.name!="auto-"+sha or stage.parent.name!="builds" or stage.parent.parent.parent!=pathlib.Path("/home"):raise ValueError("invalid stage")
    source=stage/"source";archive=stage/"source.tar.gz"
    if source.exists() or source.is_symlink() or not archive.is_file() or archive.is_symlink() or stage.stat().st_mode&0o077:raise ValueError("invalid verified archive stage")
    h=hashlib.sha256()
    with archive.open("rb") as f:
        for item in iter(lambda:f.read(1024*1024),b""):h.update(item)
        if h.hexdigest()!=arc_hash:raise ValueError("source archive checksum mismatch")
        f.seek(0)
        # Extract the exact verified file descriptor ourselves, never trust a
        # previously extracted working directory or files from another build.
        source.mkdir(mode=0o700)
        with tarfile.open(fileobj=f,mode="r:gz") as t:t.extractall(source,filter="data")
    if not (source/"Dockerfile").is_file() or (stage/"build-receipt.json").exists():raise ValueError("build stage requires clean review")
    tag=f"oxsteed-auto-combined:sha-{sha}-config-{fp[:12]}"
    trace=stage/"build.log";iid=stage/"candidate-id"
    if trace.exists() or iid.exists():raise ValueError("uncertain prior build")
    env={"PATH":os.environ["PATH"],"HOME":os.environ.get("HOME","/root"),**cfg}
    cmd=["docker","build","--platform","linux/arm64","--progress","plain",
      "--build-arg","SOURCE_COMMIT="+sha,"--build-arg","COMMIT_SHA="+sha,"--build-arg","SENTRY_RELEASE="+sha,"--build-arg","VITE_APP_VERSION="+sha]
    cmd.extend(v for key in KEYS for v in ["--build-arg",key]);cmd.extend(["--iidfile",str(iid),"-t",tag,"."])
    with trace.open("xb") as out:
        proc=subprocess.Popen(cmd,cwd=source,env=env,stdout=out,stderr=subprocess.STDOUT,start_new_session=True)
        misses=0;deadline=time.monotonic()+1200
        try:
            while proc.poll() is None:
                time.sleep(10);misses=0 if ready() else misses+1
                if misses>=2 or time.monotonic()>deadline:raise RuntimeError("build guard aborted")
            if proc.returncode!=0:raise RuntimeError("cloud build failed")
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid,signal.SIGTERM)
                try:proc.wait(timeout=15)
                except subprocess.TimeoutExpired:os.killpg(proc.pid,signal.SIGKILL);proc.wait()
    obj=json.loads(subprocess.check_output(["docker","image","inspect",tag],stderr=subprocess.DEVNULL))[0]
    if obj["Architecture"]!="arm64" or obj["Os"]!="linux" or obj["Config"]["User"]!="node" or obj["Config"]["Labels"].get("org.opencontainers.image.revision")!=sha:raise ValueError("image identity mismatch")
    if SECRET_KEYS.intersection(x.split("=",1)[0] for x in obj["Config"].get("Env",[])):raise ValueError("unexpected runtime credential in image configuration")
    # Verify actual frontend bundle matches the known browser-public DSN.
    check='const fs=require("fs"),p=require("path");const v=process.env.EXPECT_PUBLIC_DSN;let ok=!v;function walk(d){for(const f of fs.readdirSync(d,{withFileTypes:true})){const a=p.join(d,f.name);if(f.isDirectory())walk(a);else if(/\\.(?:js|mjs|html)$/.test(f.name)&&!ok)ok=fs.readFileSync(a,"utf8").includes(v)}}walk("/app/client/dist/assets");if(!ok)process.exit(3)'
    subprocess.run(["docker","run","--rm","--network","none","--read-only","--no-healthcheck","--cap-drop","ALL","-e","EXPECT_PUBLIC_DSN","--entrypoint","node",tag,"-e",check],env={"PATH":os.environ["PATH"],"HOME":os.environ.get("HOME","/root"),"EXPECT_PUBLIC_DSN":cfg["VITE_SENTRY_DSN"]},check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=60)
    if not ready():raise ValueError("public readiness failed post-build")
    result={"sha":sha,"tree":tree,"archiveSha256":arc_hash,"architecture":"arm64","imageId":obj["Id"],"tag":tag,"publicConfigFingerprint":fp}
    with (stage/"build-receipt.json").open("x") as f:json.dump(result,f);f.write("\n")
    print(json.dumps(result))
if __name__=="__main__":
    try:main()
    except Exception as e:print("Cloud build refused:",str(e) if isinstance(e,(ValueError,RuntimeError)) else type(e).__name__);raise SystemExit(1)

#!/usr/bin/env python3
"""Private Mac web-only runtime staging and compare-and-set rollback."""
import json,pathlib,re,subprocess,sys,time,urllib.parse as url
HOME=pathlib.Path.home()
SSH=["/usr/bin/ssh","-F",str(HOME/".ssh/oxsteed_gcp_build_config"),"-T","oxsteed-gcp-build-arm-01"]
DOCKER=["docker","--context","colima"]
INITIAL="cdf755d5bd9a0ef763c7ba5fa55dd056437998b0"
NET="ox-mac-secondary-591-net";EDGE="ox-mac-release-routing-edge"
SHA=re.compile(r"[a-f0-9]{40}\Z");DIGEST=re.compile(r"sha256:[a-f0-9]{64}\Z")
REGISTRY="us-central1-docker.pkg.dev/oxsteed-build-trial/oxsteed-verified-images/combined@"
def name(sha):
    if not SHA.fullmatch(sha):raise ValueError("invalid revision")
    return "ox-mac-secondary-wms-acl-web" if sha==INITIAL else f"ox-mac-release-{sha[:12]}-web"
def run(args,timeout=90,inp=None):
    return subprocess.check_output(DOCKER+args,input=inp,stderr=subprocess.DEVNULL,timeout=timeout).decode().strip()
def exists(n):return subprocess.run(DOCKER+["container","inspect",n],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
def inspect(n):return json.loads(run(["inspect",n]))[0]
def check_release(r):
    if not SHA.fullmatch(r.get("sha","")) or not DIGEST.fullmatch(r.get("digest","")) or not isinstance(r.get("schema"),int) or r["schema"]<=0:raise ValueError("release identity")
    return r
def check_ready(d,r,mode="delegated"):
    m=d["releaseMetadata"];c=d["checks"]["migrations"];w=d["checks"]["workers"]
    return d["status"]=="ready" and m["gitSha"]==r["sha"] and m["imageDigest"]==r["digest"] and c["ok"] is True and c["applied"]==c["expected"]==r["schema"] and c["pendingCount"]==c["unexpectedCount"]==0 and w["ok"] is True and w["mode"]==mode
def ready(n,r):
    try:return check_ready(json.loads(run(["exec",n,"curl","-fsS","--max-time","6","http://127.0.0.1:5000/ready"],timeout=9)),r)
    except (subprocess.SubprocessError,ValueError,KeyError):return False
def local_ready(r,port=55247,mode="delegated"):
    try:return check_ready(json.loads(subprocess.check_output(["curl","-fsS","--max-time","8",f"http://127.0.0.1:{port}/ready"],stderr=subprocess.DEVNULL,timeout=10)),r,mode)
    except (subprocess.SubprocessError,ValueError,KeyError):return False
def wait(n,r,seconds=180):
    for _ in range(seconds//2):
        if ready(n,r):return
        time.sleep(2)
    raise RuntimeError("Mac candidate not ready")
def rewrite(raw,host,port,schemes):
    q=url.urlsplit(raw)
    if q.scheme not in schemes or not q.hostname or (q.scheme in {'postgres','postgresql'} and not q.username) or not q.password or q.fragment or "@" not in q.netloc:
        raise ValueError("required scoped database/redis URL invalid")
    auth=q.netloc.rsplit("@",1)[0]
    return url.urlunsplit((q.scheme,f"{auth}@{host}:{port}",q.path,q.query,""))
def rewrite_env(raw,b):
    v={}
    for line in raw.decode("utf8").splitlines():
        k,sep,value=line.partition("=")
        if not sep or not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*",k) or k in v or "\r" in value or "\0" in value:raise ValueError("invalid env payload")
        v[k]=value
    if v.get("WMS_RUNTIME_ENABLED")!="false" or v.get("OXSTEED_USERS_CONTACT_ENCRYPTED_READS","false") not in ("false",""):raise ValueError("activation policy changed; independent release review required")
    main=url.urlsplit(v["DATABASE_URL"])
    for k,role in (("WMS_OPERATOR_DATABASE_URL","oxsteed_wms_operator"),("WMS_CLIENT_DATABASE_URL","oxsteed_wms_client")):
        d=url.urlsplit(v[k])
        if d.hostname!=main.hostname or d.port!=main.port or d.path!=main.path or d.username!=role:raise ValueError("scoped WMS database must share exact authoritative database")
        v[k]=rewrite(v[k],"cloud-pg",55202,{"postgres","postgresql"})
    v["DATABASE_URL"]=rewrite(v["DATABASE_URL"],"cloud-pg",55202,{"postgres","postgresql"})
    v["REDIS_URL"]=rewrite(v["REDIS_URL"],"cloud-redis",55203,{"redis","rediss"})
    v.update(WMS_RUNTIME_ENABLED="false",OXSTEED_RUNTIME_ROLE="web",OXSTEED_MANAGED_WORKER="false",
        BACKGROUND_READINESS_URL="http://cloud-bg:55206/ready",CLAMAV_HOST="cloud-clam",CLAMAV_PORT="55205",
        SOURCE_COMMIT=b["sha"],GIT_SHA=b["sha"],COMMIT_SHA=b["sha"],IMAGE_DIGEST=b["digest"],OXSTEED_RELEASE_IMAGE=b["registryRef"])
    v.pop("BACKGROUND_READINESS_FALLBACK_URL",None)
    return ("".join(k+"="+value+"\n" for k,value in v.items())).encode()
def matches(n,r,build=None):
    obj=inspect(n)
    values=dict(x.split("=",1) for x in obj["Config"]["Env"] if "=" in x)
    if values.get("SOURCE_COMMIT")!=r["sha"] or values.get("IMAGE_DIGEST")!=r["digest"] or values.get("OXSTEED_RUNTIME_ROLE")!="web" or values.get("WMS_RUNTIME_ENABLED")!="false":raise ValueError("Mac runtime identity mismatch")
    if build is not None and obj["Image"]!=build["imageId"]:raise ValueError("Mac runtime image mismatch")
    if set(obj["NetworkSettings"]["Networks"])!={NET} or obj["HostConfig"].get("PortBindings"):raise ValueError("Mac runtime not private web only")
    return obj
def pointer():return run(["exec",EDGE,"cat","/routing/target"])
def stage(base,b):
    old=name(base["sha"]);new=name(b["sha"])
    if pointer()!=old or not local_ready(base) or not ready(old,base) or not local_ready(base,55206,"combined"):raise ValueError("Mac previous release not healthy")
    if exists(new):raise ValueError("candidate name already exists")
    if not DIGEST.fullmatch(b.get("imageId","")) or b.get("registryRef")!=REGISTRY+b["digest"]:raise ValueError("invalid candidate image receipt")
    img=json.loads(run(["image","inspect",b["registryRef"]]))[0]
    if img["Id"]!=b["imageId"] or img["Architecture"]!="arm64" or img["Config"]["Labels"].get("org.opencontainers.image.revision")!=b["sha"]:raise ValueError("Mac candidate image mismatch")
    # Runtime secret material flows only through private IAP to Docker stdin.
    # It must not appear in terminal output, disk, command arguments, or receipts.
    raw=subprocess.check_output(SSH+["sudo -n cat /var/lib/oxsteed-prod-591/app.env"],stderr=subprocess.DEVNULL,timeout=15)
    data=rewrite_env(raw,b)
    cmd=["run","-d","--name",new,"--pull","never","--restart","no","--user","0:0","--network",NET,
         "--memory","768m","--memory-swap","768m","--cpus","0.75","--pids-limit","256","--env-file","/dev/stdin"]
    for a in ("cloud-bg","cloud-pg","cloud-redis","cloud-clam"):cmd+=["--add-host",a+":192.168.5.2"]
    cmd+=["-v","tdrapz1vvcoftfwsk7fcdq0h_oxsteed-web-assets:/app/server/runtime/web-assets","-v","ox-mac-secondary-591-uploads:/app/server/runtime/uploads","-v","ox-mac-secondary-591-meta:/app/server/runtime/release-metadata:ro","--label","traefik.enable=false",b["registryRef"]]
    try:run(cmd,inp=data)
    finally:del raw,data
    wait(new,b)
    matches(new,b,b)
def switch(old,new):
    if pointer()==new:return
    if pointer()!=old:raise ValueError("Mac pointer mismatch")
    image=inspect(EDGE)["Image"]
    run(["run","--rm","--network","none","--pull","never","--read-only","--cap-drop","ALL","--no-healthcheck","--user","0:0","--entrypoint","node","-v","ox-mac-release-routing:/routing",image,"/routing/proxy.cjs","switch","mac","/routing/target",old,new])
    if pointer()!=new:raise RuntimeError("Mac pointer not verified")
def stop(n):
    run(["update","--restart=no",n]);run(["stop","--time","90",n],timeout=110)
    if inspect(n)["State"]["Running"]:raise RuntimeError("Mac runtime not stopped")
def drain(base,b):
    old=name(base["sha"]);new=name(b["sha"])
    if pointer()!=new or not local_ready(b) or not ready(new,b):raise ValueError("Mac candidate not serving")
    matches(old,base);stop(old);run(["update","--restart=unless-stopped",new]);wait(new,b,60)
def restore(base,b):
    old=name(base["sha"]);new=name(b["sha"])
    if pointer() not in (old,new):raise ValueError("unknown Mac pointer")
    matches(old,base)
    if not inspect(old)["State"]["Running"]:run(["start",old])
    wait(old,base,120);run(["update","--restart=unless-stopped",old]);switch(new,old)
    if exists(new):
        matches(new,b,b)
        if inspect(new)["State"]["Running"]:stop(new)
    if not local_ready(base):raise RuntimeError("Mac rollback not verified")
def main():
    if len(sys.argv)!=4:raise ValueError("exact op/base/candidate required")
    op=sys.argv[1];base=check_release(json.loads(sys.argv[2]));b=check_release(json.loads(sys.argv[3]))
    if op=="current":return {"ok":pointer()==name(base["sha"]) and ready(name(base["sha"]),base) and local_ready(base)}
    if base["sha"]==b["sha"] or base["schema"]!=b["schema"]:raise ValueError("not ordinary release")
    if op=="stage":stage(base,b)
    elif op=="standby":
        return {"ok":matches(name(b["sha"]),b,b)["State"]["Running"] and ready(name(b["sha"]),b)}
    elif op=="switch":switch(name(base["sha"]),name(b["sha"]))
    elif op=="drain":drain(base,b)
    elif op=="restore":restore(base,b)
    elif op=="web-ready":return {"ok":ready(name(b["sha"]),b) and local_ready(b)}
    else:raise ValueError("unknown operation")
    return {"ok":True}
if __name__=="__main__":
    try:print(json.dumps(main()))
    except (OSError,ValueError,RuntimeError,KeyError,subprocess.SubprocessError) as e:
        print("Mac rollout operation refused:",type(e).__name__,file=sys.stderr);raise SystemExit(1)

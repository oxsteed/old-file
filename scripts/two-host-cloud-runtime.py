#!/usr/bin/env python3
"""Trusted root-side rollout control. Only fixed hosts, volumes and roles."""
import importlib.util,json,os,pathlib,re,subprocess,sys,time
ROOT=pathlib.Path("/var/lib/oxsteed-prod-591")
NET="ox-prod-591-net";EDGE="ox-prod-591-edge";EGRESS="ox-prod-591-egress"
INITIAL="cdf755d5bd9a0ef763c7ba5fa55dd056437998b0"
SHA=re.compile(r"[a-f0-9]{40}\Z");DIGEST=re.compile(r"sha256:[a-f0-9]{64}\Z")
REGISTRY="us-central1-docker.pkg.dev/oxsteed-build-trial/oxsteed-verified-images/combined@"
def names(sha):
    if not SHA.fullmatch(sha):raise ValueError("invalid revision")
    if sha==INITIAL:return "ox-prod-wms-acl-web","ox-prod-wms-acl-worker"
    return f"ox-prod-release-{sha[:12]}-web",f"ox-prod-release-{sha[:12]}-worker"
def run(args,timeout=90,inp=None):
    return subprocess.check_output(["docker",*args],input=inp,stderr=subprocess.DEVNULL,timeout=timeout).decode().strip()
def exists(name):
    return subprocess.run(["docker","container","inspect",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
def inspect(name):
    return json.loads(run(["inspect",name]))[0]
def check_identity(v):
    if not SHA.fullmatch(v.get("sha","")) or not DIGEST.fullmatch(v.get("digest","")) or not isinstance(v.get("schema"),int) or v["schema"]<=0:raise ValueError("release identity")
    return v
def ready(name,release,mode):
    try:
        d=json.loads(run(["exec",name,"curl","-fsS","--max-time","6","http://127.0.0.1:5000/ready"],timeout=9))
        c=d["checks"]["migrations"];w=d["checks"]["workers"];m=d["releaseMetadata"]
        return d["status"]=="ready" and m["gitSha"]==release["sha"] and m["imageDigest"]==release["digest"] and c["ok"] is True and c["applied"]==c["expected"]==release["schema"] and c["pendingCount"]==c["unexpectedCount"]==0 and w["ok"] is True and w["mode"]==mode
    except (subprocess.SubprocessError,ValueError,KeyError):return False
def wait(name,release,mode,seconds=180):
    for _ in range(seconds//2):
        if ready(name,release,mode):return
        time.sleep(2)
    raise RuntimeError("runtime readiness not verified")
def worker_admit():
    location=ROOT/"release-worker-broker/two-host-worker-targets.py"
    spec=importlib.util.spec_from_file_location("worker_targets",location)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    return m,ROOT/"worker-admission.json"
def exact_manifest(old,new=None):
    return {"version":1,"current":old,"candidate":new}
def change_admission(expected,new):
    m,p=worker_admit();actual=m.read(p)
    if actual==new:return
    m.write(p,expected,new)
def workers_running():
    result=[]
    for name in run(["ps","--filter","network="+NET,"--format","{{.Names}}"]).splitlines():
        obj=inspect(name)
        if NET not in obj["NetworkSettings"]["Networks"]:continue
        env=dict(x.split("=",1) for x in obj["Config"].get("Env",[]) if "=" in x)
        entrypoint=obj["Config"].get("Entrypoint") or []
        app_default=any(x=="scripts/docker-entrypoint.sh" or x=="/app/server/scripts/docker-entrypoint.sh" for x in entrypoint)
        if env.get("OXSTEED_RUNTIME_ROLE")=="combined" or (app_default and not env.get("OXSTEED_RUNTIME_ROLE") and (env.get("SOURCE_COMMIT") or env.get("GIT_SHA"))):result.append(name)
    return set(result)
def sole(release):
    _,name=names(release["sha"]);m,p=worker_admit()
    if m.read(p)!=exact_manifest(name) or workers_running()!={name} or not ready(name,release,"combined"):
        return False
    obj=inspect(name)
    if set(obj["NetworkSettings"]["Networks"])!={NET,EGRESS} or obj["HostConfig"]["RestartPolicy"]["Name"]!="unless-stopped":
        return False
    return subprocess.run(["docker","exec",name,"test","-e","/run/oxsteed-worker-active"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
def verify_image(b):
    if not DIGEST.fullmatch(b.get("imageId","")) or b.get("registryRef")!=REGISTRY+b["digest"]:raise ValueError("image receipt")
    obj=json.loads(run(["image","inspect",b["registryRef"]]))[0]
    if obj["Id"]!=b["imageId"] or obj["Architecture"]!="arm64" or obj["Config"]["Labels"].get("org.opencontainers.image.revision")!=b["sha"]:
        raise ValueError("cloud candidate image identity")
def container_matches(name,release,role,build=None):
    obj=inspect(name);values=dict(x.split("=",1) for x in obj["Config"]["Env"] if "=" in x)
    if values.get("SOURCE_COMMIT")!=release["sha"] or values.get("IMAGE_DIGEST")!=release["digest"] or values.get("OXSTEED_RUNTIME_ROLE")!=role or values.get("WMS_RUNTIME_ENABLED")!="false":
        raise ValueError("container release or runtime role mismatch")
    if build is not None and obj["Image"]!=build["imageId"]:raise ValueError("container image mismatch")
    return obj
def runtime_policy(base):
    # This initial deployment lane is valid only while explicit WMS/contact
    # activation remains deferred. Do not silently disable an activated feature
    # or activate a staged encryption flag from a changed root environment.
    file=ROOT/"app.env"
    if file.is_symlink() or file.stat().st_uid!=0 or file.stat().st_mode&0o077:return False
    values={}
    for line in file.read_text().splitlines():
        k,sep,val=line.partition("=")
        if not sep or k in values:return False
        values[k]=val
    if values.get("WMS_RUNTIME_ENABLED")!="false" or values.get("OXSTEED_USERS_CONTACT_ENCRYPTED_READS","false") not in ("false",""):return False
    web,worker=names(base["sha"])
    for n,role in ((web,"web"),(worker,"combined")):
        obj=container_matches(n,base,role)
        current=dict(e.split("=",1) for e in obj["Config"]["Env"] if "=" in e)
        if current.get("OXSTEED_USERS_CONTACT_ENCRYPTED_READS","false") not in ("false",""):return False
    return True
def stage(base,b):
    oldweb,oldworker=names(base["sha"]);web,worker=names(b["sha"])
    if not runtime_policy(base) or not sole(base) or not ready(oldweb,base,"delegated"):raise ValueError("previous release not healthy")
    if exists(web) or exists(worker):raise ValueError("candidate names already exist")
    verify_image(b)
    src=ROOT/"app.env"
    if src.is_symlink() or src.stat().st_uid!=0 or src.stat().st_mode&0o077:raise ValueError("unsafe env file")
    common=["--pull","never","--restart","no","--user","0:0","--network",NET,"--env-file",str(src),
          "-e","WMS_RUNTIME_ENABLED=false","-e","SOURCE_COMMIT="+b["sha"],"-e","GIT_SHA="+b["sha"],"-e","COMMIT_SHA="+b["sha"],
          "-e","IMAGE_DIGEST="+b["digest"],"-e","OXSTEED_RELEASE_IMAGE="+b["registryRef"],
          "-v","ox-prod-591-assets:/app/server/runtime/web-assets","-v","ox-prod-591-uploads:/app/server/runtime/uploads","-v","ox-prod-591-meta:/app/server/runtime/release-metadata:ro"]
    run(["run","-d","--name",worker,*common,"-e","OXSTEED_RUNTIME_ROLE=combined","-e","OXSTEED_MANAGED_WORKER=true",b["registryRef"]])
    wait(worker,b,"combined-standby")
    obj=container_matches(worker,b,"combined",b)
    if set(obj["NetworkSettings"]["Networks"])!={NET}:raise RuntimeError("standby worker has unexpected network")
    run(["exec",worker,"test","!","-e","/run/oxsteed-worker-active"])
    change_admission(exact_manifest(oldworker),exact_manifest(oldworker,worker))
    run(["run","-d","--name",web,*common,"-e","OXSTEED_RUNTIME_ROLE=web","-e","OXSTEED_MANAGED_WORKER=false",
          "-e","BACKGROUND_READINESS_URL=http://"+worker+":5000/ready","-e","BACKGROUND_READINESS_FALLBACK_URL=http://"+oldworker+":5000/ready",
          b["registryRef"]])
    wait(web,b,"delegated")
    run(["network","connect",EDGE,web])
    wait(web,b,"delegated")
    if set(container_matches(web,b,"web",b)["NetworkSettings"]["Networks"])!={NET,EDGE}:raise RuntimeError("web network mismatch")
    # Probe from the existing tunnel-side private network independently.
    expected=json.dumps({"sha":b["sha"],"digest":b["digest"],"schema":b["schema"]})
    js='const x=JSON.parse(process.argv[2]);fetch("http://"+process.argv[1]+":5000/ready").then(r=>r.json()).then(d=>{if(d.status!=="ready"||d.releaseMetadata.gitSha!==x.sha||d.releaseMetadata.imageDigest!==x.digest||d.checks.workers.mode!=="delegated"||d.checks.migrations.applied!==x.schema)process.exit(2)}).catch(()=>process.exit(3));'
    run(["run","--rm","--network",EDGE,"--pull","never","--read-only","--cap-drop","ALL","--no-healthcheck","--entrypoint","node",b["imageId"],"-e",js,web,expected],timeout=60)
def verify_standby(base,b):
    w,worker=names(b["sha"]);_,oldworker=names(base["sha"]);m,p=worker_admit()
    if m.read(p)!=exact_manifest(oldworker,worker) or workers_running()!={oldworker,worker}:return False
    if not ready(oldworker,base,"combined") or not ready(worker,b,"combined-standby") or not ready(w,b,"delegated"):return False
    return set(container_matches(worker,b,"combined",b)["NetworkSettings"]["Networks"])=={NET}
def pointer():
    return run(["exec","ox-prod-release-routing-edge","cat","/routing/target"])
def switch(old,new):
    if pointer()==new:return
    if pointer()!=old:raise ValueError("cloud pointer not expected")
    image=inspect("ox-prod-release-routing-edge")["Image"]
    run(["run","--rm","--network","none","--pull","never","--read-only","--cap-drop","ALL","--no-healthcheck","--user","0:0","--entrypoint","node","-v","ox-prod-release-routing:/routing",image,"/routing/proxy.cjs","switch","cloud","/routing/target",old,new])
    if pointer()!=new:raise RuntimeError("cloud pointer not verified")
def stop(name):
    run(["update","--restart=no",name]);run(["stop","--time","90",name],timeout=110)
    if inspect(name)["State"]["Running"]:raise RuntimeError("container not stopped")
def proxy_ready(b):
    # A fresh loopback TCP connection through the actual stable proxy, not
    # a request to the candidate directly or a reused Cloudflare connection.
    js = """const x=JSON.parse(process.argv[1]);const h=require('http');const q=h.get({hostname:'127.0.0.1',port:5000,path:'/ready',agent:false,timeout:5000},r=>{let s='';r.on('data',d=>{s+=d;if(s.length>65536)q.destroy()});r.on('end',()=>{try{const d=JSON.parse(s),m=d.releaseMetadata,c=d.checks.migrations,w=d.checks.workers;if(r.statusCode!==200||d.status!=='ready'||m.gitSha!==x.sha||m.imageDigest!==x.digest||c.ok!==true||c.applied!==x.schema||c.expected!==x.schema||c.pendingCount!==0||c.unexpectedCount!==0||w.ok!==true||w.mode!=='delegated')process.exitCode=2;}catch{process.exitCode=3;}});});q.on('timeout',()=>q.destroy());q.on('error',()=>process.exitCode=4);"""
    try:
        run(["exec","ox-prod-release-routing-edge","node","-e",js,json.dumps({k:b[k] for k in ("sha","digest","schema")})],timeout=12)
        return True
    except (subprocess.SubprocessError,ValueError,KeyError):return False
def drain(base,b):
    oldweb,_=names(base["sha"]);web,_=names(b["sha"])
    if pointer()!=web or not ready(web,b,"delegated") or not proxy_ready(b):raise ValueError("cloud candidate not serving")
    container_matches(oldweb,base,"web")
    stop(oldweb);run(["update","--restart=unless-stopped",web])
    wait(web,b,"delegated",60)
def handoff(base,b):
    _,old=names(base["sha"]);web,new=names(b["sha"])
    if not verify_standby(base,b) or pointer()!=web:raise ValueError("worker handoff preconditions")
    if inspect(names(base["sha"])[0])["State"]["Running"]:raise ValueError("old web still serving")
    run(["exec",new,"test","!","-e","/run/oxsteed-worker-active"])
    run(["network","connect",EGRESS,new])
    run(["exec","-u","0",new,"sh","-c","umask 077; touch /run/oxsteed-worker-active"])
    time.sleep(3)
    if not ready(old,base,"combined") or not ready(new,b,"combined-standby"):raise RuntimeError("worker lease fence failed")
    run(["exec","-u","0",old,"rm","-f","/run/oxsteed-worker-active"])
    stop(old);wait(new,b,"combined",160)
    run(["update","--restart=unless-stopped",new])
    change_admission(exact_manifest(old,new),exact_manifest(new))
    if not sole(b):raise RuntimeError("candidate sole worker not verified")
def restore_worker(base,b):
    _,old=names(base["sha"]);_,new=names(b["sha"]);m,p=worker_admit()
    current=m.read(p)
    if current not in (exact_manifest(old),exact_manifest(old,new),exact_manifest(new)):raise ValueError("unexpected admission for rollback")
    if exists(new):
        container_matches(new,b,"combined",b)
        if inspect(new)["State"]["Running"]:
            run(["exec","-u","0",new,"rm","-f","/run/oxsteed-worker-active"]);stop(new)
        if inspect(new)["State"]["Running"]:raise RuntimeError("replacement not stopped")
    if current!=exact_manifest(old):change_admission(current,exact_manifest(old))
    container_matches(old,base,"combined")
    if not inspect(old)["State"]["Running"]:run(["start",old])
    run(["exec","-u","0",old,"sh","-c","umask 077; touch /run/oxsteed-worker-active"])
    run(["update","--restart=unless-stopped",old]);wait(old,base,"combined",160)
    if not sole(base):raise RuntimeError("rollback worker not verified")
def restore_origin(base,b):
    old,_=names(base["sha"]);new,_=names(b["sha"])
    if pointer() not in (old,new):raise ValueError("unknown cloud pointer")
    container_matches(old,base,"web")
    if not inspect(old)["State"]["Running"]:run(["start",old])
    wait(old,base,"delegated",120);run(["update","--restart=unless-stopped",old])
    switch(new,old)
    if exists(new):
        container_matches(new,b,"web",b)
        if inspect(new)["State"]["Running"]:stop(new)
    if not ready(old,base,"delegated"):raise RuntimeError("rollback cloud web unready")
def main():
    if os.geteuid()!=0 or len(sys.argv)!=4:raise ValueError("root exact operation required")
    op=sys.argv[1];base=check_identity(json.loads(sys.argv[2]));b=check_identity(json.loads(sys.argv[3]))
    if op=="sole":return {"ok":sole(base)}
    if op=="policy":return {"ok":runtime_policy(base)}
    if base["sha"]==b["sha"] or base["schema"]!=b["schema"]:raise ValueError("not ordinary release")
    if op=="stage":stage(base,b)
    elif op=="standby":return {"ok":verify_standby(base,b)}
    elif op=="switch":switch(names(base["sha"])[0],names(b["sha"])[0])
    elif op=="drain":drain(base,b)
    elif op=="handoff":handoff(base,b)
    elif op=="restore-worker":restore_worker(base,b)
    elif op=="restore-origin":restore_origin(base,b)
    elif op=="web-ready":return {"ok":ready(names(b["sha"])[0],b,"delegated")}
    else:raise ValueError("unknown operation")
    return {"ok":True}
if __name__=="__main__":
    try:print(json.dumps(main()))
    except (OSError,ValueError,RuntimeError,KeyError,subprocess.SubprocessError) as e:
        print("Cloud rollout operation refused:",type(e).__name__,file=sys.stderr);raise SystemExit(1)

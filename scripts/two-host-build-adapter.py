#!/usr/bin/env python3
"""Mac coordinator: exact Git object => guarded cloud build => private registry => verified Mac image."""
import hashlib,json,os,pathlib,re,select,shlex,signal,struct,subprocess,sys,tempfile,time
ROOT=pathlib.Path(__file__).resolve().parent
GIT="/usr/bin/git"
HOME=pathlib.Path.home()
SSH=["/usr/bin/ssh","-F",str(HOME/".ssh/oxsteed_gcp_build_config"),"-T","-o","ServerAliveInterval=15","-o","ServerAliveCountMax=2","-o","BatchMode=yes","oxsteed-gcp-build-arm-01"]
CLOUDSDK=HOME/".local/share/oxsteed-gcp-cli"
GCLOUD=CLOUDSDK/"google-cloud-sdk/bin/gcloud"
GCP_ENV={**os.environ,"CLOUDSDK_CONFIG":str(CLOUDSDK/"config"),"CLOUDSDK_PYTHON":str(HOME/".local/share/uv/python/cpython-3.11-macos-aarch64-none/bin/python3.11"),"CLOUDSDK_CORE_DISABLE_USAGE_REPORTING":"true"}
REGISTRY="us-central1-docker.pkg.dev"
REPO=REGISTRY+"/oxsteed-build-trial/oxsteed-verified-images/combined"
SHA=re.compile(r"[a-f0-9]{40}\Z");DIGEST=re.compile(r"sha256:[a-f0-9]{64}\Z");HASH=re.compile(r"[a-f0-9]{64}\Z")
class SshTransportFailure(Exception):pass
def run(cmd,inp=None,env=None,timeout=120):
 p=subprocess.run(cmd,input=inp,stdin=subprocess.DEVNULL if inp is None else None,env=env,timeout=timeout,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
 if p.returncode:
  if cmd[0]==SSH[0] and p.returncode==255:raise SshTransportFailure()
  raise RuntimeError("release operation failed; output suppressed")
 return p.stdout
def github_gate(sha,tree,cwd):
 if not SHA.fullmatch(sha) or not SHA.fullmatch(tree):raise ValueError("invalid source")
 actual=run([GIT,"-C",str(cwd),"rev-parse",sha+"^{tree}"]).decode().strip()
 if actual!=tree:raise ValueError("source tree mismatch")
 code='const p=require(process.argv[1]);const check=p.checkDefault(process.argv[2]);if(!check.ok)process.exit(1);'
 run(["node","-e",code,str(ROOT/"two-host-release-plan.cjs"),sha])
def token(kind):
 if kind not in ("writer","reader"):raise ValueError("invalid registry role")
 return run([str(GCLOUD),"auth","print-access-token","--quiet","--impersonate-service-account",f"oxsteed-image-{kind}@oxsteed-build-trial.iam.gserviceaccount.com"],env=GCP_ENV)
class BuildFailure(Exception):
 def __init__(self,stage,reason):
  self.stage,self.reason=stage,reason
  super().__init__(stage+":"+reason)
 def receipt(self):
  return {"status":"build_refused","stage":self.stage,"reason":self.reason}
def guarded(stage,fn):
 try:return fn()
 except BuildFailure:raise
 except subprocess.TimeoutExpired:raise BuildFailure(stage,"timeout") from None
 except SshTransportFailure:raise BuildFailure(stage,"ssh_transport") from None
 except OSError:raise BuildFailure(stage,"startup_or_io") from None
 except Exception:raise BuildFailure(stage,"operation_or_validation") from None
def stop_child(p):
 if p is None:return
 # Popen children have individual process groups, including SSH ProxyCommand.
 # Don't leave a producer or proxy waiting on a pipe after adapter failure.
 if p.poll() is None:
  try:os.killpg(p.pid,signal.SIGTERM)
  except ProcessLookupError:pass
  try:p.wait(timeout=3)
  except subprocess.TimeoutExpired:
   try:os.killpg(p.pid,signal.SIGKILL)
   except ProcessLookupError:pass
   p.wait(timeout=3)
 for f in (p.stdin,p.stdout,p.stderr):
  if f is not None:
   try:f.close()
   except OSError:pass
RECEIVER_REASONS={"invalid_source","unsafe_parent","stage_exists","unsafe_stage","partial_stream","protocol_error","empty_archive","hash_mismatch","final_exists","remote_io"}
def receiver_receipt(p,remaining):
 # Called only after the child exits. A malicious/noisy child cannot make
 # this an unbounded read; any oversized or non-machine response is refused.
 try:
  fd=p.stdout.fileno();os.set_blocking(fd,False);raw=bytearray()
  while len(raw)<=1024:
   r,_,_=select.select([fd],[],[],remaining())
   if not r:raise BuildFailure("archive_receive","timeout")
   try:data=os.read(fd,1025-len(raw))
   except BlockingIOError:continue
   if not data:return json.loads(raw)
   raw.extend(data)
  raise ValueError()
 except BuildFailure:raise
 except Exception:raise BuildFailure("archive_receive","receipt_invalid") from None
def receiver_failure(p,rc,remaining):
 if rc==255:raise BuildFailure("archive_transfer","ssh_transport")
 v=receiver_receipt(p,remaining)
 if isinstance(v,dict) and set(v)=={"status","reason"} and v.get("status")=="archive_refused" and v.get("reason") in RECEIVER_REASONS:
  raise BuildFailure("archive_receive",v["reason"])
 raise BuildFailure("archive_receive","receipt_invalid")
def git_failure_reason(rc,stderr):
 # Fixed allowlisted categories only. Never store paths, repository names,
 # object ids, command text or raw stderr in release history.
 if rc<0:return "git_signal"
 text=bytes(stderr).decode("utf-8","replace").lower()
 categories=(
  ("git_repository",("not a git repository",)),
  ("git_ownership",("dubious ownership","unsafe repository")),
  ("git_permission",("permission denied","operation not permitted","access denied")),
  ("git_object",("bad object","not a valid object","failed to read object","unable to read tree","could not read object","object file")),
  ("git_resource",("cannot fork","resource temporarily unavailable","out of memory","unable to fork")),
  ("git_io",("no space left","input/output error","could not open","unable to create","read error")),
  ("git_pipe",("broken pipe",)),
 )
 for category,phrases in categories:
  if any(p in text for p in phrases):return category
 return "git_exit"
def stream_archive(git_cmd,ssh_cmd,timeout=300,expected_sha=None):
 if timeout<=0 or expected_sha is not None and not SHA.fullmatch(expected_sha):raise ValueError("invalid transfer input")
 framed=expected_sha is not None
 a=b=None;h=hashlib.sha256();size=0;pending=b"";eof=False;err_eof=False;finalized=False
 err_prefix=bytearray();dst=None
 deadline=time.monotonic()+timeout
 def remaining():
  n=deadline-time.monotonic()
  if n<=0:raise BuildFailure("archive_transfer","timeout")
  return n
 try:
  try:a=subprocess.Popen(git_cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True)
  except OSError:raise BuildFailure("archive_git_start","startup_or_io") from None
  src,err=a.stdout.fileno(),a.stderr.fileno();os.set_blocking(src,False);os.set_blocking(err,False)
  # Start the receiver only after Git emitted real bytes. Local repository,
  # object, access or startup failures cannot create an empty remote stage.
  # Keep process groups for bounded cleanup: exact Node ancestry tests found
  # no evidence that setsid alone explains the historical failure.
  while not finalized or pending:
   if eof and err_eof and not finalized:
    try:gr=a.wait(timeout=remaining())
    except subprocess.TimeoutExpired:raise BuildFailure("archive_transfer","timeout") from None
    if gr!=0:raise BuildFailure("archive_transfer",git_failure_reason(gr,err_prefix))
    if size<=0:raise BuildFailure("archive_transfer","empty_archive")
    if framed:pending=struct.pack(">I",0)+h.digest()
    finalized=True
    if not pending:break
   reads=([src] if not eof and not pending else [])+([err] if not err_eof else [])
   r,w,_=select.select(reads,[dst] if pending and dst is not None else [],[],remaining())
   if not r and not w:raise BuildFailure("archive_transfer","timeout")
   if err in r:
    try:data=os.read(err,65536)
    except BlockingIOError:data=None
    if data is not None:
     if not data:err_eof=True
     else:
      # Drain arbitrary stderr without blocking Git or growing memory/disk.
      err_prefix.extend(data[:max(0,16384-len(err_prefix))])
   if src in r:
    try:data=os.read(src,65536)
    except BlockingIOError:data=None
    if data is not None:
     if not data:eof=True
     else:
      if b is None:
       try:b=subprocess.Popen(ssh_cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE if framed else subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
       except OSError:raise BuildFailure("archive_ssh_start","startup_or_io") from None
       dst=b.stdin.fileno();os.set_blocking(dst,False)
      pending=(struct.pack(">I",len(data))+data) if framed else data;size+=len(data);h.update(data)
   if w:
    try:sent=os.write(dst,pending)
    except BlockingIOError:continue
    except BrokenPipeError:
     try:rc=b.wait(timeout=min(remaining(),3))
     except subprocess.TimeoutExpired:rc=None
     if framed and rc is not None and rc!=0:receiver_failure(b,rc,remaining)
     raise BuildFailure("archive_transfer","ssh_transport" if rc==255 else "broken_pipe") from None
    if sent<=0:raise BuildFailure("archive_transfer","broken_pipe")
    pending=pending[sent:]
  if b is None:raise BuildFailure("archive_transfer","empty_archive")
  b.stdin.close()
  try:sr=b.wait(timeout=remaining())
  except subprocess.TimeoutExpired:raise BuildFailure("archive_transfer","timeout") from None
  if sr!=0:
   if framed:receiver_failure(b,sr,remaining)
   raise BuildFailure("archive_transfer","ssh_transport" if sr==255 else "ssh_exit")
  if framed:
   v=receiver_receipt(b,remaining)
   if not isinstance(v,dict) or set(v)!={"status","sha","archiveSha256","bytes"} or v.get("status")!="archive_ready" or v.get("sha")!=expected_sha or v.get("archiveSha256")!=h.hexdigest() or type(v.get("bytes")) is not int or v["bytes"]!=size:
    raise BuildFailure("archive_receive","receipt_mismatch")
  return h.hexdigest()
 finally:
  try:stop_child(a)
  finally:stop_child(b)
def archive(sha,cwd):
 if not SHA.fullmatch(sha):raise BuildFailure("archive_stage","operation_or_validation")
 dest="builds/auto-"+sha
 code=guarded("archive_stage",lambda:(ROOT/"two-host-archive-receiver.py").read_text())
 # One command, one SSH startup: code is pinned trusted receiver source,
 # never candidate source. SHA is already validated; quote each argument.
 command="/usr/bin/python3 -c "+shlex.quote(code)+" "+shlex.quote(sha)
 checksum=guarded("archive_transfer",lambda:stream_archive(
  [GIT,"-C",str(cwd),"archive","--format=tar.gz",sha],
  SSH+[command],expected_sha=sha))
 return dest,checksum
def cloud_build(sha,tree,dest,checksum):
 cmd=f'sudo -n python3 - --sha {sha} --tree {tree} --archive-sha256 {checksum} --stage "$HOME/{dest}"'
 b=json.loads(run(SSH+[cmd],inp=(ROOT/"two-host-cloud-build.py").read_bytes(),timeout=1300))
 if b.get("sha")!=sha or b.get("tree")!=tree or b.get("archiveSha256")!=checksum or b.get("architecture")!="arm64" or not DIGEST.fullmatch(b.get("imageId","")) or not HASH.fullmatch(b.get("publicConfigFingerprint","")):raise ValueError("cloud build receipt invalid")
 return b
def publish(b,dest):
 sha,image,fp=b["sha"],b["imageId"],b["publicConfigFingerprint"]
 run(SSH+[f'umask 077; cat > "$HOME/{dest}/push-auto-image.sh"'],inp=(ROOT/"two-host-registry-push.sh").read_bytes())
 push=run(SSH+[f'bash "$HOME/{dest}/push-auto-image.sh" {sha} {image} {fp}'],inp=token("writer"),timeout=600)
 p=json.loads(push)
 if not DIGEST.fullmatch(p.get("digest","")) or p.get("registryRef")!=REPO+"@"+p["digest"] or p.get("imageId")!=image:raise ValueError("registry receipt mismatch")
 return p
def pull_mac(b,p):
 with tempfile.TemporaryDirectory(prefix="oxsteed-auto-registry-reader-") as cfg:
  env={**os.environ,"DOCKER_HOST":"unix://"+str(HOME/".colima/default/docker.sock")}
  run(["docker","--config",cfg,"login","-u","oauth2accesstoken","--password-stdin",REGISTRY],inp=token("reader"),env=env)
  try:run(["docker","--config",cfg,"pull","--platform","linux/arm64",p["registryRef"]],env=env,timeout=900)
  finally:
   try:run(["docker","--config",cfg,"logout",REGISTRY],env=env)
   except Exception:pass
 obj=json.loads(run(["docker","--context","colima","image","inspect",p["registryRef"]]))[0]
 if obj["Architecture"]!="arm64" or obj["Os"]!="linux" or obj["Id"]!=b["imageId"] or obj["Config"]["Labels"].get("org.opencontainers.image.revision")!=b["sha"] or p["registryRef"] not in obj.get("RepoDigests",[]):raise ValueError("Mac image identity mismatch")
 run(["node",str(ROOT/"verify-container-shutdown.cjs"),"--image",p["registryRef"],"--context","colima"],timeout=120)
def build(sha,tree,cwd):
 guarded("github_gate",lambda:github_gate(sha,tree,cwd))
 dest,checksum=archive(sha,cwd)
 b=guarded("cloud_build",lambda:cloud_build(sha,tree,dest,checksum))
 # Refuse to publish a stale default even if the build itself passed.
 guarded("github_publish_gate",lambda:github_gate(sha,tree,cwd))
 p=guarded("registry_publish",lambda:publish(b,dest));guarded("mac_pull",lambda:pull_mac(b,p))
 return {**b,**p}
def interrupted(signum,frame):raise BuildFailure("adapter","interrupted")
if __name__=="__main__":
 signal.signal(signal.SIGTERM,interrupted);signal.signal(signal.SIGINT,interrupted)
 try:
  if len(sys.argv)!=4:raise ValueError("Use exact SHA, tree and authorized checkout")
  print(json.dumps(build(sys.argv[1],sys.argv[2],pathlib.Path(sys.argv[3]).resolve())))
 except BuildFailure as e:
  print(json.dumps(e.receipt()));raise SystemExit(1)
 except Exception:
  print(json.dumps(BuildFailure("adapter","operation_or_validation").receipt()));raise SystemExit(1)

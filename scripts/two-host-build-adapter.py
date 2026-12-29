#!/usr/bin/env python3
"""Mac coordinator: exact Git object => guarded cloud build => private registry => verified Mac image."""
import hashlib,json,os,pathlib,re,subprocess,sys,tempfile
ROOT=pathlib.Path(__file__).resolve().parent
HOME=pathlib.Path.home()
SSH=["ssh","-F",str(HOME/".ssh/oxsteed_gcp_build_config"),"-T","-o","ServerAliveInterval=15","-o","ServerAliveCountMax=2","oxsteed-gcp-build-arm-01"]
CLOUDSDK=HOME/".local/share/oxsteed-gcp-cli"
GCLOUD=CLOUDSDK/"google-cloud-sdk/bin/gcloud"
GCP_ENV={**os.environ,"CLOUDSDK_CONFIG":str(CLOUDSDK/"config"),"CLOUDSDK_PYTHON":str(HOME/".local/share/uv/python/cpython-3.11-macos-aarch64-none/bin/python3.11"),"CLOUDSDK_CORE_DISABLE_USAGE_REPORTING":"true"}
REGISTRY="us-central1-docker.pkg.dev"
REPO=REGISTRY+"/oxsteed-build-trial/oxsteed-verified-images/combined"
SHA=re.compile(r"[a-f0-9]{40}\Z");DIGEST=re.compile(r"sha256:[a-f0-9]{64}\Z");HASH=re.compile(r"[a-f0-9]{64}\Z")
def run(cmd,inp=None,env=None,timeout=120):
 p=subprocess.run(cmd,input=inp,env=env,timeout=timeout,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
 if p.returncode:raise RuntimeError("release operation failed; output suppressed")
 return p.stdout
def github_gate(sha,tree,cwd):
 if not SHA.fullmatch(sha) or not SHA.fullmatch(tree):raise ValueError("invalid source")
 actual=run(["git","-C",str(cwd),"rev-parse",sha+"^{tree}"]).decode().strip()
 if actual!=tree:raise ValueError("source tree mismatch")
 code='const p=require(process.argv[1]);const check=p.checkDefault(process.argv[2]);if(!check.ok)process.exit(1);'
 run(["node","-e",code,str(ROOT/"two-host-release-plan.cjs"),sha])
def token(kind):
 if kind not in ("writer","reader"):raise ValueError("invalid registry role")
 return run([str(GCLOUD),"auth","print-access-token","--quiet","--impersonate-service-account",f"oxsteed-image-{kind}@oxsteed-build-trial.iam.gserviceaccount.com"],env=GCP_ENV)
def archive(sha,cwd):
 dest="builds/auto-"+sha
 run(SSH+[f'set -eu; umask 077; test ! -e "$HOME/{dest}"; mkdir -p "$HOME/{dest}"; chmod 700 "$HOME/{dest}"'])
 a=subprocess.Popen(["git","-C",str(cwd),"archive","--format=tar.gz",sha],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
 b=subprocess.Popen(SSH+[f'umask 077; cat > "$HOME/{dest}/source.tar.gz"'],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 h=hashlib.sha256();size=0
 try:
  for data in iter(lambda:a.stdout.read(65536),b""):
   h.update(data);size+=len(data);b.stdin.write(data)
  b.stdin.close()
  if a.wait()!=0 or b.wait()!=0 or size<=0:raise RuntimeError("archive transfer failed")
 finally:
  for p in (a,b):
   if p.poll() is None:p.terminate();p.wait()
 checksum=h.hexdigest()
 remote=run(SSH+[f'sha256sum "$HOME/{dest}/source.tar.gz"']).decode().split()[0]
 if remote!=checksum:raise ValueError("archive transfer mismatch")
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
 github_gate(sha,tree,cwd)
 dest,checksum=archive(sha,cwd)
 b=cloud_build(sha,tree,dest,checksum)
 # Refuse to publish a stale default even if the build itself passed.
 github_gate(sha,tree,cwd)
 p=publish(b,dest);pull_mac(b,p)
 return {**b,**p}
if __name__=="__main__":
 try:
  if len(sys.argv)!=4:raise ValueError("Use exact SHA, tree and authorized checkout")
  print(json.dumps(build(sys.argv[1],sys.argv[2],pathlib.Path(sys.argv[3]).resolve())))
 except Exception as e:
  print("Automatic build refused:",str(e) if isinstance(e,(ValueError,RuntimeError)) else type(e).__name__,file=sys.stderr);raise SystemExit(1)

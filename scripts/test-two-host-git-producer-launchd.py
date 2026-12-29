#!/usr/bin/env python3
"""Opt-in Mac read-only launchd ancestry proof; not a CI/deployment script.

Use only an independently reviewed adapter file/hash and authorized Git
checkout. One local Git archive goes into a local fake receiver that hashes
and discards bytes. No SSH, hosts, release operations, or active service files.
"""
import argparse,hashlib,json,os,pathlib,plistlib,re,shlex,subprocess,sys,tempfile,textwrap,time,uuid
SHA=re.compile(r"[a-f0-9]{40}\Z")
HASH=re.compile(r"[a-f0-9]{64}\Z")
RECEIVER=r"""
import sys,struct,hashlib,json,time
time.sleep(1);h=hashlib.sha256();size=0;read=sys.stdin.buffer.read
while True:
 head=read(4)
 if len(head)!=4:sys.exit(2)
 n=struct.unpack('>I',head)[0]
 if not n:break
 if n>65536:sys.exit(3)
 b=read(n)
 if len(b)!=n:sys.exit(4)
 h.update(b);size+=len(b)
if read(32)!=h.digest() or read(1):sys.exit(5)
print(json.dumps({'status':'archive_ready','sha':sys.argv[1],'archiveSha256':h.hexdigest(),'bytes':size}))
"""
PROBE=r"""
import sys,pathlib,json,importlib.util,hashlib,time,shutil
adapter,expected,repo,sha,receiver=sys.argv[1:]
if hashlib.sha256(pathlib.Path(adapter).read_bytes()).hexdigest()!=expected:sys.exit(2)
spec=importlib.util.spec_from_file_location('reviewed_adapter',adapter);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
result={'gitResolved':shutil.which('git'),'pythonVersion':sys.version.split()[0]}
try:
 begin=time.monotonic()
 h=m.stream_archive([getattr(m,'GIT','git'),'-C',repo,'archive','--format=tar.gz',sha],[sys.executable,receiver,sha],timeout=60,expected_sha=sha)
 result.update(success=True,hashLength=len(h),elapsedSeconds=round(time.monotonic()-begin,2))
except m.BuildFailure as e:result.update(success=False,stage=e.stage,reason=e.reason)
print(json.dumps(result))
"""
NODE=r"""
const fs=require('fs'),{spawnSync}=require('child_process');
const [py,adapter,expected,repo,sha,receiver,out,once]=process.argv.slice(2);
try{fs.closeSync(fs.openSync(once,'wx',0o600));}catch{process.exit(0);}
const r=spawnSync('python3',[py,adapter,expected,repo,sha,receiver],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:70000});
let o;try{o=JSON.parse(r.stdout)}catch{o={success:false,rc:r.status,stderrBytes:r.stderr?.length||0}}
fs.writeFileSync(out,JSON.stringify(o));
"""
def main():
 if sys.platform!="darwin":raise ValueError("Mac-only opt-in proof")
 p=argparse.ArgumentParser();p.add_argument("--repo",required=True);p.add_argument("--sha",required=True);p.add_argument("--adapter",required=True);p.add_argument("--adapter-sha256",required=True);p.add_argument("--node",required=True);p.add_argument("--timer",action="store_true");a=p.parse_args()
 repo=pathlib.Path(a.repo).resolve();adapter=pathlib.Path(a.adapter).resolve();node=pathlib.Path(a.node)
 if not SHA.fullmatch(a.sha) or not HASH.fullmatch(a.adapter_sha256) or not repo.is_dir() or not node.is_absolute() or not node.is_file() or adapter.name!="two-host-build-adapter.py" or hashlib.sha256(adapter.read_bytes()).hexdigest()!=a.adapter_sha256:raise ValueError("exact reviewed input required")
 label="com.oxsteed.archive-readonly-test."+uuid.uuid4().hex;domain=f"gui/{os.getuid()}"
 path=str(pathlib.Path.home()/".local/bin")+":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
 with tempfile.TemporaryDirectory(prefix="ox-archive-launchd-test-") as temp:
  d=pathlib.Path(temp);py=d/"probe.py";js=d/"probe.cjs";receiver=d/"receiver.py";out=d/"result.json";shell=d/"probe.sh"
  py.write_text(PROBE);js.write_text(NODE);receiver.write_text(RECEIVER)
  shell.write_text("cd "+shlex.quote(str(adapter.parent))+"\numask 077\nexec "+shlex.join([str(node),str(js),str(py),str(adapter),a.adapter_sha256,str(repo),a.sha,str(receiver),str(out),str(d/"once")])+"\n")
  job={"Label":label,"ProgramArguments":["/bin/bash",str(shell)],"RunAtLoad":not a.timer,"EnvironmentVariables":{"PATH":path},"StandardErrorPath":str(d/"stderr"),"StandardOutPath":str(d/"stdout")}
  if a.timer:job["StartInterval"]=2
  plist=d/"probe.plist";plist.write_bytes(plistlib.dumps(job))
  boot=subprocess.run(["/bin/launchctl","bootstrap",domain,str(plist)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  if boot.returncode:raise RuntimeError("disposable launchd bootstrap refused")
  try:
   limit=time.monotonic()+80
   while not out.exists() and time.monotonic()<limit:time.sleep(.5)
   if not out.exists():raise RuntimeError("disposable probe timed out")
   result=json.loads(out.read_text());result["timerTriggered"]=a.timer
  finally:
   cleanup=subprocess.run(["/bin/launchctl","bootout",domain+"/"+label],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   absent=subprocess.run(["/bin/launchctl","print",domain+"/"+label],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   if cleanup.returncode or absent.returncode==0:raise RuntimeError("disposable launchd cleanup unverified")
  result["testUnitRemoved"]=True;print(json.dumps(result))
  if result.get("success") is not True:raise SystemExit(1)
if __name__=="__main__":main()

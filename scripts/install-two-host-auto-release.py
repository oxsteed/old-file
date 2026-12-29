#!/usr/bin/env python3
"""Install an exact locally reviewed controller bundle; observer remains opt-in."""
import hashlib, json, os, pathlib, plistlib, re, shutil, shlex, subprocess, sys, tempfile
HOME=pathlib.Path.home()
BASE=HOME/".local/share/oxsteed-two-host-release"
LABEL="com.oxsteed.two-host-release"
FILES=("two-host-auto-release.cjs","two-host-release-plan.cjs","two-host-release-coordinator.cjs","two-host-release-receipt.cjs","coolify-two-host-history.cjs","build-two-host-history-image.cjs","verify-web-release.cjs","verify-container-shutdown.cjs","two-host-build-adapter.py","two-host-archive-receiver.py","two-host-cloud-build.py","two-host-registry-push.sh","two-host-schema-preflight.py","two-host-backup-adapter.py","two-host-cloud-runtime.py","two-host-mac-runtime.py")
def command(args,timeout=120):
    return subprocess.check_output(args,stderr=subprocess.DEVNULL,timeout=timeout)
def hashfile(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def verify_bundle(bundle,commit):
    if bundle.is_symlink() or bundle.stat().st_mode&0o077:raise ValueError("unsafe bundle")
    manifest=json.loads((bundle/"manifest.json").read_text())
    if manifest.get("commit")!=commit or set(manifest.get("files",{}))!=set(FILES):raise ValueError("bundle manifest mismatch")
    for name,expected in manifest["files"].items():
        p=bundle/name
        if p.is_symlink() or p.stat().st_mode&0o077 or hashfile(p)!=expected:raise ValueError("bundle file mismatch")
def setup(repo,commit,enable):
    if not re.fullmatch(r"[a-f0-9]{40}",commit):raise ValueError("exact commit required")
    if command(["git","-C",str(repo),"status","--porcelain"]).strip():raise ValueError("reviewed worktree must be clean")
    if command(["git","-C",str(repo),"rev-parse","HEAD"]).decode().strip()!=commit:raise ValueError("reviewed source not exact HEAD")
    BASE.mkdir(parents=True,mode=0o700,exist_ok=True)
    if BASE.is_symlink() or BASE.stat().st_mode&0o077:raise ValueError("unsafe release directory")
    bundle=BASE/("bundle-"+commit)
    state=BASE/"state";state.mkdir(mode=0o700,exist_ok=True)
    if not bundle.exists():
        with tempfile.TemporaryDirectory(prefix=".bundle-",dir=BASE) as tmp:
            p=pathlib.Path(tmp)/"bundle";p.mkdir(mode=0o700)
            record={"commit":commit,"files":{}}
            for name in FILES:
                data=command(["git","-C",str(repo),"show",commit+":scripts/"+name])
                f=p/name
                with f.open("xb") as out:out.write(data);os.fchmod(out.fileno(),0o600);out.flush();os.fsync(out.fileno())
                record["files"][name]=hashfile(f)
            (p/"manifest.json").write_text(json.dumps(record,sort_keys=True,indent=2)+"\n")
            os.chmod(p/"manifest.json",0o600)
            os.rename(p,bundle)
    verify_bundle(bundle,commit)
    node=shutil.which("node")
    if not node:raise ValueError("node unavailable")
    env={**os.environ,"PATH":str(HOME/".local/bin")+":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"}
    result=json.loads(subprocess.check_output([node,str(bundle/"two-host-auto-release.cjs"),"--inspect",str(repo),str(state)],env=env,stderr=subprocess.DEVNULL,timeout=180))
    if result.get("kind")!="already_live" or result.get("checks",{}).get("ok") is not True:raise ValueError("live baseline verification not established")
    if not enable:
        print(json.dumps({"bundle":str(bundle),"state":str(state),"verifiedBaseline":result["sha"],"observerEnabled":False}));return
    unit=HOME/"Library/LaunchAgents"/(LABEL+".plist");domain=f"gui/{os.getuid()}"
    if unit.exists() or subprocess.run(["launchctl","print",domain+"/"+LABEL],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:raise ValueError("observer already exists")
    if subprocess.run(["launchctl","print",domain+"/com.oxsteed.web-release"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:raise ValueError("old competing observer active")
    # Pin the actual control-plane bytes before every invocation, independent of
    # repository changes. The candidate cannot change the installed observer.
    wrapper=bundle/"run-observer.sh"
    if wrapper.exists():raise ValueError("existing wrapper requires reconciliation")
    lines=["#!/bin/bash","set -Eeuo pipefail","umask 077","cd "+shlex.quote(str(bundle))]
    for n in FILES:
        lines.append("test \"$(/usr/bin/shasum -a 256 "+n+" | /usr/bin/awk '{print $1}')\" = "+hashfile(bundle/n))
    lines.append("exec "+shlex.quote(node)+" "+shlex.quote(str(bundle/"two-host-auto-release.cjs"))+" --once "+shlex.quote(str(repo))+" "+shlex.quote(str(state)))
    with wrapper.open("x") as out:out.write("\n".join(lines)+"\n")
    os.chmod(wrapper,0o700)
    log=BASE/"observer.log";err=BASE/"observer-error.log"
    for p in (log,err):
        with p.open("a"):pass
        os.chmod(p,0o600)
    payload={"Label":LABEL,"ProgramArguments":["/bin/bash",str(wrapper)],"RunAtLoad":True,"StartInterval":180,"ThrottleInterval":30,
        "StandardOutPath":str(log),"StandardErrorPath":str(err),"EnvironmentVariables":{"PATH":env["PATH"]}}
    with unit.open("xb") as f:os.fchmod(f.fileno(),0o600);plistlib.dump(payload,f)
    try:subprocess.run(["launchctl","bootstrap",domain,str(unit)],check=True)
    except BaseException:unit.unlink(missing_ok=True);raise
    print(json.dumps({"bundle":str(bundle),"state":str(state),"verifiedBaseline":result["sha"],"observerEnabled":True}))
if __name__=="__main__":
    os.umask(0o077)
    try:
        if len(sys.argv)!=4 or sys.argv[1] not in ("--stage","--enable"):raise ValueError("usage: --stage or --enable <reviewed checkout> <commit>")
        setup(pathlib.Path(sys.argv[2]).resolve(),sys.argv[3],sys.argv[1]=="--enable")
    except (OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print("Observer setup refused:",type(e).__name__,file=sys.stderr);raise SystemExit(1)

#!/usr/bin/env python3
"""Install a separate persistent private IAP readiness link; leave data links alone."""
import json, os, pathlib, plistlib, subprocess, time
home=pathlib.Path.home()
label="com.oxsteed.cloud-release-worker-link"
unit=home/"Library/LaunchAgents"/(label+".plist")
domain=f"gui/{os.getuid()}"
config=home/".ssh/oxsteed_gcp_build_config"
assert config.is_file() and not unit.exists()
assert subprocess.run(["launchctl","print",domain+"/"+label],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode != 0
assert subprocess.run(["lsof","-iTCP:55206","-sTCP:LISTEN","-n","-P"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode != 0
def proof(url):
    data=json.loads(subprocess.check_output(["curl","-fsS","--max-time","6",url],stderr=subprocess.DEVNULL))
    assert data["status"]=="ready" and data["checks"]["workers"]["mode"]=="combined"
    assert data["releaseMetadata"]["gitSha"]=="cdf755d5bd9a0ef763c7ba5fa55dd056437998b0"
proof("http://127.0.0.1:55204/ready")
args=["/usr/bin/ssh","-F",str(config),"-NT","-o","ExitOnForwardFailure=yes","-o","ServerAliveInterval=15","-o","ServerAliveCountMax=2","-L","127.0.0.1:55206:127.0.0.1:55206","oxsteed-gcp-build-arm-01"]
payload={"Label":label,"ProgramArguments":args,"RunAtLoad":True,"KeepAlive":True,"ThrottleInterval":10}
with unit.open("xb") as f:
    os.chmod(unit,0o600)
    plistlib.dump(payload,f)
try:
    subprocess.run(["launchctl","bootstrap",domain,str(unit)],check=True)
    for i in range(20):
        try:
            proof("http://127.0.0.1:55206/ready")
            break
        except (OSError,ValueError,AssertionError,subprocess.CalledProcessError):
            time.sleep(1)
    else:raise RuntimeError("private worker link not ready")
    proof("http://127.0.0.1:55204/ready")
except BaseException:
    subprocess.run(["launchctl","bootout",domain+"/"+label],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    unit.unlink(missing_ok=True)
    raise
print("Independent private IAP worker link verified; legacy database/Redis link unchanged")

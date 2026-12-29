#!/usr/bin/env python3
"""Exact, reversible update of the installed encrypted backup's readiness source."""
import hashlib,json,os,pathlib,subprocess,tempfile
root=pathlib.Path("/var/lib/oxsteed-prod-591")
script=root/"cloud-encrypted-backup.sh"
prior=root/"cloud-encrypted-backup.before-worker-broker.sh"
expected="530b81f4333a0e65098411d00a105b492cb708f88e27be501b633b2e0da3a3a4"
assert os.geteuid()==0 and not prior.exists() and not script.is_symlink()
old=script.read_bytes()
assert hashlib.sha256(old).hexdigest()==expected
assert old.count(b"http://127.0.0.1:55204/ready")==1
assert subprocess.run(["systemctl","is-active","--quiet","oxsteed-encrypted-cloud-backup.service"]).returncode != 0
def ready(port):
    d=json.loads(subprocess.check_output(["curl","-fsS","--max-time","6",f"http://127.0.0.1:{port}/ready"]))
    assert d["status"]=="ready" and d["checks"]["workers"]["mode"]=="combined"
    return d["releaseMetadata"]
assert ready(55204)==ready(55206)
new=old.replace(b"http://127.0.0.1:55204/ready",b"http://127.0.0.1:55206/ready")
# Avoid a snapshot labeled with the wrong SHA if worker ownership changed while
# encrypted streams were being captured. Refuse to publish that mixed snapshot.
needle=b'cd "$dest"\nmv -- "$tmp" "$dest/$id"'
assert new.count(needle)==1
post=(b'end_release=$(curl -fsS --max-time 6 http://127.0.0.1:55206/ready | python3 -c \'import json,sys;d=json.load(sys.stdin);assert d["status"]=="ready" and d["checks"]["workers"]["mode"]=="combined";print(d["releaseMetadata"]["gitSha"])\')\n'
      b'[[ "$end_release" == "$release" ]]\n')
new=new.replace(needle,post+needle)
subprocess.run(["bash","-n"],input=new,check=True)
with prior.open("xb") as f:
    os.chmod(prior,0o700);f.write(old);f.flush();os.fsync(f.fileno())
fd,tmp=tempfile.mkstemp(prefix=".encrypted-backup-",dir=root)
try:
    with os.fdopen(fd,"wb") as f:f.write(new);f.flush();os.fsync(f.fileno())
    os.chmod(tmp,script.stat().st_mode & 0o777)
    os.replace(tmp,script)
    d=os.open(root,os.O_RDONLY);os.fsync(d);os.close(d)
finally:
    pathlib.Path(tmp).unlink(missing_ok=True)
print("Encrypted backup readiness now uses verified new worker broker; original preserved",hashlib.sha256(new).hexdigest())

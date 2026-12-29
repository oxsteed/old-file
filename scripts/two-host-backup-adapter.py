#!/usr/bin/env python3
"""Create and verify one exact new encrypted cloud/Mac/R2 recovery snapshot."""
import datetime as dt
import fcntl
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import tarfile
import tempfile

HOME=pathlib.Path.home()
REMOTE="/var/lib/oxsteed-prod-591/encrypted-backups"
PROOFS=HOME/".local/share/oxsteed-gcp-cli/proofs/combined-promote-5913244"
MIRROR=HOME/"server-backups/encrypted-cloud-primary-mirror"
SSH=["/usr/bin/ssh","-F",str(HOME/".ssh/oxsteed_gcp_build_config"),"-T","-o","ServerAliveInterval=15","-o","ServerAliveCountMax=2","oxsteed-gcp-build-arm-01"]
NAMES={"app-db.dump.age","app-globals.sql.age","redis.rdb.age","runtime-config.tar.age","MANIFEST.json","SHA256SUMS"}
SNAP=re.compile(r"encrypted-cloud-\d{8}T\d{6}Z-[a-f0-9-]{36}\Z")
SHA=re.compile(r"[a-f0-9]{40}\Z")
HASH=re.compile(r"[a-f0-9]{64}\Z")
PINNED={"upload-cloud-backup-r2.sh":"349776e19ced6114a172ab0587d2dc377d8372684307b704a6fbbab72d5f6ef6","upload-cloud-backup-r2.php":"eb559d7df9b78bed59cd69e4079f4ed7945cf122e3b1babf9e93df8ed087fd7f"}
def read(cmd,timeout=180):
    return subprocess.check_output(cmd,stderr=subprocess.DEVNULL,timeout=timeout)
def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""):h.update(chunk)
    return h.hexdigest()
def now():return dt.datetime.now(dt.timezone.utc).isoformat()
def verify(path,sha):
    checks={}
    for line in (path/"SHA256SUMS").read_text().splitlines():
        expected,name=line.split(maxsplit=1)
        if not HASH.fullmatch(expected) or name not in NAMES-{"SHA256SUMS"} or name in checks:
            raise ValueError("invalid backup checksum list")
        file=path/name
        if not file.is_file() or file.is_symlink() or digest(file)!=expected:
            raise ValueError("encrypted snapshot checksum mismatch")
        if name.endswith(".age"):
            with file.open("rb") as f:
                if f.read(21)!=b"age-encryption.org/v1":raise ValueError("unprotected archive")
        checks[name]=expected
    if set(checks)!=NAMES-{"SHA256SUMS"}:raise ValueError("missing archive")
    m=json.loads((path/"MANIFEST.json").read_text())
    if m.get("source")!=sha or m.get("encrypted") is not True or m.get("identityStoredOnServer") is not False:
        raise ValueError("backup source/encryption mismatch")
    return checks,digest(path/"SHA256SUMS")
def write_atomic(path,value):
    fd,tmp=tempfile.mkstemp(dir=path.parent,prefix=".receipt-")
    try:
        with os.fdopen(fd,"w") as f:json.dump(value,f);f.write("\n");f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:pathlib.Path(tmp).unlink(missing_ok=True)
def mirror_snapshot(snap,sha,cloud_hash):
    MIRROR.mkdir(mode=0o700,parents=True,exist_ok=True)
    dest=MIRROR/snap
    if not dest.exists():
        with tempfile.TemporaryDirectory(prefix=".auto-pending-",dir=MIRROR) as td:
            out=pathlib.Path(td)/"snapshot";out.mkdir(mode=0o700)
            cmd=SSH+[f"sudo -n tar -C {REMOTE}/{snap} -cf - -- app-db.dump.age app-globals.sql.age redis.rdb.age runtime-config.tar.age MANIFEST.json SHA256SUMS"]
            proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
            seen=set()
            try:
                with tarfile.open(fileobj=proc.stdout,mode="r|") as tar:
                    for member in tar:
                        if member.name not in NAMES or member.name in seen or not member.isfile():raise ValueError("backup archive entry invalid")
                        seen.add(member.name)
                        with tar.extractfile(member) as inp,(out/member.name).open("xb") as f:
                            os.chmod(out/member.name,0o600)
                            while chunk:=inp.read(1024*1024):f.write(chunk)
                            f.flush();os.fsync(f.fileno())
                if proc.wait(timeout=60)!=0 or seen!=NAMES:raise ValueError("backup transfer incomplete")
            finally:
                if proc.poll() is None:proc.terminate();proc.wait()
            hashes,checksum=verify(out,sha)
            if checksum!=cloud_hash:raise ValueError("cloud/Mac snapshot mismatch")
            write_atomic(out/"MIRROR-VERIFIED.json",{"snapshot":snap,"hashes":hashes,"verifiedAt":now(),"ciphertextOnly":True,"restoreVerified":False})
            try:os.rename(out,dest)
            except OSError:
                if not dest.is_dir():raise
    hashes,checksum=verify(dest,sha)
    if checksum!=cloud_hash:raise ValueError("existing Mac mirror mismatches cloud")
    proof=json.loads((dest/"MIRROR-VERIFIED.json").read_text())
    if proof.get("snapshot")!=snap or proof.get("hashes")!=hashes or proof.get("ciphertextOnly") is not True:raise ValueError("mirror proof invalid")
    return dest
def offsite(dest,checksum):
    for name,expected in PINNED.items():
        if digest(PROOFS/name)!=expected:raise ValueError("offsite publisher changed")
    # Coordinate with the existing scheduled publisher; never upload a competing
    # manifest or silently accept a different latest snapshot.
    with (PROOFS/"cloud-r2-publisher.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        receipt=dest/"R2-VERIFIED.json"
        if receipt.exists():
            r=json.loads(receipt.read_text())
            if r.get("snapshot")!=dest.name or r.get("sha256sumsSha256")!=checksum or r.get("independentOffsiteCopyVerified") is not True:raise ValueError("existing offsite receipt invalid")
        else:
            output=read(["/bin/bash",str(PROOFS/"upload-cloud-backup-r2.sh"),dest.name],timeout=600)
            if b"R2_CIPHERTEXT_ONLY_FULL_READBACK_VERIFIED" not in output:raise ValueError("offsite readback failed")
            write_atomic(receipt,{"snapshot":dest.name,"sha256sumsSha256":checksum,"ciphertextOnly":True,"independentOffsiteCopyVerified":True,"restoreVerified":False,"verifiedAt":now()})
def create(sha):
    if not SHA.fullmatch(sha):raise ValueError("invalid release")
    start=dt.datetime.now(dt.timezone.utc)
    snap=read(SSH+["sudo -n /var/lib/oxsteed-prod-591/cloud-encrypted-backup.sh"],timeout=600).decode().strip()
    if not SNAP.fullmatch(snap):raise ValueError("backup busy or no fresh snapshot")
    timestamp=dt.datetime.strptime(snap[16:32],"%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    if timestamp < start-dt.timedelta(seconds=5):raise ValueError("stale snapshot")
    proof=read(SSH+[f"sudo -n sh -c 'cd {REMOTE}/{snap} && sha256sum -c SHA256SUMS >/dev/null && sha256sum SHA256SUMS'"]).decode().split()[0]
    if not HASH.fullmatch(proof):raise ValueError("cloud backup checksum invalid")
    dest=mirror_snapshot(snap,sha,proof)
    offsite(dest,proof)
    return {"releaseSha":sha,"snapshot":snap,"manifestSha256":digest(dest/"MANIFEST.json"),"cloudVerified":True,"macVerified":True,"offsiteVerified":True,"verifiedAt":now()}
if __name__=="__main__":
    os.umask(0o077)
    try:
        if len(sys.argv)!=2:raise ValueError("exact release SHA required")
        print(json.dumps(create(sys.argv[1])))
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError,KeyError) as e:
        print("Encrypted backup not verified:",type(e).__name__,file=sys.stderr)
        raise SystemExit(1)

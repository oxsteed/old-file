#!/usr/bin/env python3
"""Single SSH archive transaction. Only exact never-existing private stage."""
import hashlib,json,os,pathlib,re,stat,struct,sys
SHA=re.compile(r"[a-f0-9]{40}\Z")
MAX_CHUNK=65536
PART="source.tar.gz.part"
FINAL="source.tar.gz"
class Refusal(Exception):
 def __init__(self,reason):self.reason=reason

def read_exact(stream,n):
 out=bytearray()
 while len(out)<n:
  b=stream.read(n-len(out))
  if not b:raise Refusal("partial_stream")
  out.extend(b)
 return bytes(out)

def receive(sha,stream):
 if not SHA.fullmatch(sha or ""):raise Refusal("invalid_source")
 os.umask(0o077)
 parent=pathlib.Path.home()/"builds"
 # This pre-existing trusted build workspace must not be a symlink or writable
 # by other users. Never create/change parent permission on this operation.
 try:
  pd=os.open(parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 except OSError:raise Refusal("unsafe_parent") from None
 stage="auto-"+sha;sd=None
 try:
  info=os.fstat(pd)
  if not stat.S_ISDIR(info.st_mode) or info.st_uid!=os.geteuid() or info.st_mode&0o022:raise Refusal("unsafe_parent")
  try:os.mkdir(stage,0o700,dir_fd=pd)
  except FileExistsError:raise Refusal("stage_exists") from None
  os.fsync(pd)
  sd=os.open(stage,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=pd)
  info=os.fstat(sd)
  if info.st_uid!=os.geteuid() or stat.S_IMODE(info.st_mode)!=0o700:raise Refusal("unsafe_stage")
  fd=os.open(PART,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=sd)
  os.fsync(sd)
  h=hashlib.sha256();size=0
  # No deletion/cleanup of failed stage or partial evidence on any exception.
  with os.fdopen(fd,"wb") as out:
   while True:
    n=struct.unpack(">I",read_exact(stream,4))[0]
    if n==0:break
    if n>MAX_CHUNK:raise Refusal("protocol_error")
    # Preserve every received byte of a truncated frame as partial evidence.
    while n:
     data=stream.read(n)
     if not data:raise Refusal("partial_stream")
     out.write(data);h.update(data);size+=len(data);n-=len(data)
   expected=read_exact(stream,32)
   if stream.read(1):raise Refusal("protocol_error")
   if size==0:raise Refusal("empty_archive")
   if h.digest()!=expected:raise Refusal("hash_mismatch")
   out.flush();os.fsync(out.fileno())
  # Atomic no-overwrite commit; if a final name unexpectedly exists, preserve
  # both instead of replacing it. Same-directory hardlink then unlink.
  try:os.link(PART,FINAL,src_dir_fd=sd,dst_dir_fd=sd,follow_symlinks=False)
  except FileExistsError:raise Refusal("final_exists") from None
  os.unlink(PART,dir_fd=sd);os.fsync(sd)
  return {"status":"archive_ready","sha":sha,"archiveSha256":h.hexdigest(),"bytes":size}
 finally:
  if sd is not None:os.close(sd)
  os.close(pd)

if __name__=="__main__":
 try:
  if len(sys.argv)!=2:raise Refusal("invalid_source")
  print(json.dumps(receive(sys.argv[1],sys.stdin.buffer)))
 except Refusal as e:
  print(json.dumps({"status":"archive_refused","reason":e.reason}));raise SystemExit(1)
 except Exception:
  print(json.dumps({"status":"archive_refused","reason":"remote_io"}));raise SystemExit(1)

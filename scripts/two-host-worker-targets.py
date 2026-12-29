#!/usr/bin/env python3
"""Root-owned narrow worker admission file; no Docker API exposure."""
import json,os,pathlib,re,stat,tempfile
NAME=re.compile(r"(?:ox-prod-wms-acl-worker|ox-prod-release-[a-f0-9]{12}-(?:worker|bridge-worker))\Z")
def validate(value):
 if not isinstance(value,dict) or set(value)!={"version","current","candidate"} or value["version"]!=1:raise ValueError("invalid worker admission")
 current=value["current"];candidate=value["candidate"]
 if not isinstance(current,str) or not NAME.fullmatch(current):raise ValueError("invalid current worker")
 if candidate is not None and (not isinstance(candidate,str) or not NAME.fullmatch(candidate) or candidate==current):raise ValueError("invalid candidate worker")
 return tuple(x for x in (current,candidate) if x is not None)
def read(file):
 info=file.lstat()
 if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.geteuid() or stat.S_IMODE(info.st_mode)!=0o600 or info.st_size>512:raise ValueError("unsafe worker admission")
 raw=json.loads(file.read_text());validate(raw);return raw
def write(file,expected,new):
 validate(expected);validate(new)
 lock=file.with_name(file.name+".lock")
 fd=os.open(lock,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 temp=None
 try:
  if read(file)!=expected:raise ValueError("worker admission compare-and-set failed")
  out,temp=tempfile.mkstemp(prefix=file.name+".next.",dir=file.parent)
  with os.fdopen(out,"w") as f:json.dump(new,f);f.write("\n");f.flush();os.fsync(f.fileno())
  os.chmod(temp,0o600);os.replace(temp,file);temp=None
  d=os.open(file.parent,os.O_RDONLY);os.fsync(d);os.close(d)
 finally:
  os.close(fd);lock.unlink()
  if temp is not None:pathlib.Path(temp).unlink(missing_ok=True)

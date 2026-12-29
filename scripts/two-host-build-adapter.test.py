#!/usr/bin/env python3
"""Disposable local subprocess tests; no SSH, GitHub, Docker or production."""
import hashlib,importlib.util,pathlib,subprocess,sys,tempfile,time,unittest
from unittest.mock import patch
path=pathlib.Path(__file__).with_name("two-host-build-adapter.py")
spec=importlib.util.spec_from_file_location("build_adapter",path)
adapter=importlib.util.module_from_spec(spec);spec.loader.exec_module(adapter)
class AdapterTest(unittest.TestCase):
 def invoke(self,producer,consumer,timeout=3):
  return adapter.stream_archive([sys.executable,"-c",producer],[sys.executable,"-c",consumer],timeout)
 def test_stream_bounded_exact(self):
  data=b"synthetic"*9000
  with tempfile.TemporaryDirectory() as d:
   out=pathlib.Path(d)/"archive"
   checksum=self.invoke(f"import sys;sys.stdout.buffer.write({data!r})",f"import sys,pathlib;pathlib.Path({str(out)!r}).write_bytes(sys.stdin.buffer.read())")
   self.assertEqual(checksum,hashlib.sha256(data).hexdigest())
   self.assertEqual(out.read_bytes(),data)
 def test_git_start(self):
  with self.assertRaises(adapter.BuildFailure) as e:
   adapter.stream_archive(["/does-not-exist-synthetic"],[sys.executable,"-c","pass"],1)
  self.assertEqual(e.exception.receipt(),{"status":"build_refused","stage":"archive_git_start","reason":"startup_or_io"})
 def test_ssh_start_cleans_existing_producer(self):
  children=[];actual=subprocess.Popen
  def capture(*a,**k):
   p=actual(*a,**k);children.append(p);return p
  with patch.object(adapter.subprocess,"Popen",side_effect=capture):
   with self.assertRaises(adapter.BuildFailure) as e:
    adapter.stream_archive([sys.executable,"-c","import sys,time;sys.stdout.buffer.write(b'x');sys.stdout.buffer.flush();time.sleep(30)"],["/does-not-exist-synthetic"],1)
  self.assertEqual((e.exception.stage,e.exception.reason),("archive_ssh_start","startup_or_io"))
  self.assertEqual(len(children),1);self.assertIsNotNone(children[0].poll())
 def test_transport_exit_not_claimed_empty(self):
  with self.assertRaises(adapter.BuildFailure) as e:
   self.invoke("import sys;sys.stdout.buffer.write(b'x'*1000000)","import sys;sys.exit(255)")
  self.assertEqual((e.exception.stage,e.exception.reason),("archive_transfer","ssh_transport"))
 def test_git_exit_and_empty_refused(self):
  for producer,reason in [("import sys;sys.exit(2)","git_exit"),("pass","empty_archive")]:
   with self.assertRaises(adapter.BuildFailure) as e:self.invoke(producer,"import sys;sys.stdin.buffer.read()")
   self.assertEqual(e.exception.reason,reason)
 def test_stalled_consumer_and_producer_have_deadline(self):
  for producer,consumer in [("import time;time.sleep(30)","import sys;sys.stdin.buffer.read()"),("import sys;sys.stdout.buffer.write(b'x'*10000000)","import time;time.sleep(30)")]:
   start=time.monotonic()
   with self.assertRaises(adapter.BuildFailure) as e:self.invoke(producer,consumer,.2)
   self.assertEqual(e.exception.reason,"timeout");self.assertLess(time.monotonic()-start,6)
 def test_local_git_startup_failure_never_spawns_receiver_and_sanitizes(self):
  children=[];actual=subprocess.Popen
  def capture(*a,**k):
   p=actual(*a,**k);children.append(p);return p
  with patch.object(adapter.subprocess,"Popen",side_effect=capture):
   with self.assertRaises(adapter.BuildFailure) as e:
    self.invoke("import sys;sys.stderr.write('fatal: not a git repository: /synthetic/private-path');sys.exit(128)","raise RuntimeError('receiver must not run')")
  self.assertEqual(e.exception.reason,"git_repository")
  self.assertEqual(len(children),1);self.assertEqual(children[0].returncode,128)
  self.assertNotIn("private-path",str(e.exception.receipt()))
 def test_stderr_categories_and_bounded_noisy_producer(self):
  for text,reason in [
   ("fatal: detected dubious ownership in repository","git_ownership"),
   ("fatal: Permission denied /synthetic/private","git_permission"),
   ("fatal: bad object synthetic","git_object"),
   ("error: cannot fork","git_resource"),
   ("fatal: no space left on device","git_io"),
   ("error: broken pipe","git_pipe")]:
   with self.assertRaises(adapter.BuildFailure) as e:self.invoke("import sys;sys.stderr.write("+repr(text)+");sys.exit(128)","raise RuntimeError('receiver must not run')")
   self.assertEqual(e.exception.reason,reason)
  # Stderr larger than a pipe must be drained before first archive bytes;
  # memory retains only a fixed prefix and successful transfer is unaffected.
  h=self.invoke("import sys;sys.stderr.write('x'*1000000);sys.stderr.flush();sys.stdout.buffer.write(b'valid')","import sys;sys.stdin.buffer.read()")
  self.assertEqual(h,hashlib.sha256(b"valid").hexdigest())
 def test_stage_categories_hide_exception_content(self):
  with self.assertRaises(adapter.BuildFailure) as e:
   adapter.guarded("registry_publish",lambda: (_ for _ in ()).throw(ValueError("synthetic secret content")))
  self.assertNotIn("secret",str(e.exception.receipt()))
if __name__=="__main__":unittest.main()

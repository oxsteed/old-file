#!/usr/bin/env python3
"""Local framed receiver + producer only. No SSH, remote host, Docker or provider."""
import hashlib,importlib.util,json,os,pathlib,struct,subprocess,sys,tempfile,unittest
from unittest.mock import patch
here=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("adapter",here/"two-host-build-adapter.py")
adapter=importlib.util.module_from_spec(spec);spec.loader.exec_module(adapter)
SHA="a"*40
class ArchiveTransactionTest(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
  self.root=pathlib.Path(self.tmp.name);self.builds=self.root/"builds";self.builds.mkdir(mode=0o700)
  self.stage=self.builds/("auto-"+SHA)
  self.env=patch.dict(os.environ,{"HOME":self.tmp.name});self.env.start();self.addCleanup(self.env.stop)
 def receiver(self):return [sys.executable,str(here/"two-host-archive-receiver.py"),SHA]
 def stream(self,producer,receiver=None,timeout=4):
  return adapter.stream_archive([sys.executable,"-c",producer],receiver or self.receiver(),timeout,expected_sha=SHA)
 def test_exact_stream_and_exclusive_commit(self):
  data=b"synthetic"*10000
  self.assertEqual(self.stream("import sys;sys.stdout.buffer.write(b'synthetic'*10000)"),hashlib.sha256(data).hexdigest())
  self.assertEqual((self.stage/"source.tar.gz").read_bytes(),data)
  self.assertEqual([p.name for p in self.stage.iterdir()],["source.tar.gz"])
  self.assertEqual(self.stage.stat().st_mode&0o777,0o700)
  self.assertEqual((self.stage/"source.tar.gz").stat().st_mode&0o777,0o600)
 def test_git_access_denial_before_first_byte_never_creates_stage(self):
  with self.assertRaises(adapter.BuildFailure) as e:
   self.stream("import sys;sys.stderr.write('fatal: not a git repository');sys.exit(128)")
  self.assertEqual(e.exception.reason,"git_repository")
  self.assertFalse(self.stage.exists())
 def test_remote_exit_after_stage_creation_no_build(self):
  command="import os,pathlib,sys; pathlib.Path.home().joinpath('builds','auto-'+sys.argv[1]).mkdir(mode=0o700);sys.exit(255)"
  with self.assertRaises(adapter.BuildFailure) as e:
   self.stream("import sys;sys.stdout.buffer.write(b'x'*1000000)",[sys.executable,"-c",command,SHA])
  self.assertEqual(e.exception.reason,"ssh_transport")
  self.assertTrue(self.stage.is_dir());self.assertEqual(list(self.stage.iterdir()),[])
 def test_partial_producer_failure_preserves_part(self):
  with self.assertRaises(adapter.BuildFailure) as e:
   self.stream("import sys,time;sys.stdout.buffer.write(b'x'*100000);sys.stdout.buffer.flush();time.sleep(.3);sys.exit(2)")
  self.assertEqual(e.exception.reason,"git_exit")
  self.assertTrue((self.stage/"source.tar.gz.part").is_file())
  self.assertFalse((self.stage/"source.tar.gz").exists())
 def test_competing_stage_refused_without_overwrite(self):
  self.stage.mkdir(mode=0o700);(self.stage/"source.tar.gz").write_bytes(b"preserve")
  with self.assertRaises(adapter.BuildFailure) as e:self.stream("import sys;sys.stdout.buffer.write(b'x'*100000)")
  self.assertEqual(e.exception.reason,"stage_exists")
  self.assertEqual((self.stage/"source.tar.gz").read_bytes(),b"preserve")
  self.assertFalse((self.stage/"source.tar.gz.part").exists())
 def test_two_competing_receivers_only_one_commits(self):
  data=b"same synthetic archive";payload=struct.pack(">I",len(data))+data+struct.pack(">I",0)+hashlib.sha256(data).digest()
  children=[subprocess.Popen(self.receiver(),stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE) for _ in range(2)]
  receipts=[]
  for c in children:
   out,_=c.communicate(payload,timeout=3);receipts.append((c.returncode,json.loads(out)))
  self.assertEqual(sorted(x[0] for x in receipts),[0,1])
  self.assertIn({"status":"archive_refused","reason":"stage_exists"},[x[1] for x in receipts])
  self.assertEqual((self.stage/"source.tar.gz").read_bytes(),data)
 def test_truncated_frame_preserves_received_partial_bytes(self):
  r=subprocess.run(self.receiver(),input=struct.pack(">I",100)+b"partial",capture_output=True,timeout=3)
  self.assertEqual(json.loads(r.stdout),{"status":"archive_refused","reason":"partial_stream"})
  self.assertEqual((self.stage/"source.tar.gz.part").read_bytes(),b"partial")
  self.assertFalse((self.stage/"source.tar.gz").exists())
 def test_remote_hash_mismatch_never_finalizes(self):
  data=b"synthetic";payload=struct.pack(">I",len(data))+data+struct.pack(">I",0)+bytes(32)
  r=subprocess.run(self.receiver(),input=payload,capture_output=True,timeout=3)
  self.assertNotEqual(r.returncode,0)
  self.assertEqual(json.loads(r.stdout),{"status":"archive_refused","reason":"hash_mismatch"})
  self.assertEqual((self.stage/"source.tar.gz.part").read_bytes(),data)
  self.assertFalse((self.stage/"source.tar.gz").exists())
 def test_uncertain_exit_after_final_archive_refuses_even_matching_receipt(self):
  # Emulate transport status loss after a valid receiver commit.
  cmd=[sys.executable,"-c","import subprocess,sys;subprocess.run(sys.argv[1:],check=True);sys.exit(255)",*self.receiver()]
  with self.assertRaises(adapter.BuildFailure) as e:self.stream("import sys;sys.stdout.buffer.write(b'valid archive')",cmd)
  self.assertEqual(e.exception.reason,"ssh_transport")
  self.assertEqual((self.stage/"source.tar.gz").read_bytes(),b"valid archive")
 def test_receipt_mismatch_and_overlong_refused(self):
  for response,reason in [
   (json.dumps({"status":"archive_ready","sha":SHA,"archiveSha256":"0"*64,"bytes":1}),"receipt_mismatch"),
   ("x"*1025,"receipt_invalid")]:
   cmd=[sys.executable,"-c","import sys;sys.stdin.buffer.read();print("+repr(response)+")"]
   with self.assertRaises(adapter.BuildFailure) as e:self.stream("import sys;sys.stdout.buffer.write(b'x')",cmd)
   self.assertEqual(e.exception.reason,reason)
 def test_single_command_under_launchd_style_path_with_real_git_archive(self):
  # Local fake SSH takes exactly one command and execs shell, recording only
  # number of invocations. Known installer-style PATH, no interactive shell,
  # explicit stdin. No actual SSH or production workspace.
  repo=self.root/"repo";repo.mkdir();env={"HOME":self.tmp.name,"PATH":self.tmp.name+"/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin","LANG":"C"}
  marker=self.root/"calls";fake=self.root/"fake-ssh.py"
  fake.write_text("import os,pathlib,sys; assert len(sys.argv)==2;p=pathlib.Path.home()/'calls';p.write_text(p.read_text()+'x' if p.exists() else 'x');os.execv('/bin/sh',['sh','-c',sys.argv[1]])")
  def git(*args):return subprocess.check_output(["git","-C",str(repo),*args],env=env,stderr=subprocess.DEVNULL).decode().strip()
  git("init","-q");git("config","user.email","synthetic@example.invalid");git("config","user.name","synthetic")
  (repo/"data.txt").write_text("archive proof\n");git("add","data.txt");git("commit","-qm","synthetic")
  sha=git("rev-parse","HEAD")
  with patch.dict(os.environ,env,clear=True),patch.object(adapter,"SSH",[sys.executable,str(fake)]):
   dest,checksum=adapter.archive(sha,repo)
  self.assertEqual(marker.read_text(),"x")
  self.assertEqual(dest,"builds/auto-"+sha)
  self.assertEqual(hashlib.sha256((self.root/dest/"source.tar.gz").read_bytes()).hexdigest(),checksum)
 def test_archive_failure_never_enters_cloud_build(self):
  with patch.object(adapter,"github_gate"),patch.object(adapter,"archive",side_effect=adapter.BuildFailure("archive_receive","hash_mismatch")),patch.object(adapter,"cloud_build") as build:
   with self.assertRaises(adapter.BuildFailure):adapter.build(SHA,"b"*40,self.root)
   build.assert_not_called()
if __name__=="__main__":unittest.main()

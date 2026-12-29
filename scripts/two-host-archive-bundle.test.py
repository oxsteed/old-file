#!/usr/bin/env python3
"""Verify reviewed pin integration and existing protected CI discovery.
No installer setup, release observer, remote host or provider is invoked.
"""
import hashlib,importlib.util,json,os,pathlib,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",ROOT/"install-two-host-auto-release.py")
installer=importlib.util.module_from_spec(spec);spec.loader.exec_module(installer)
class BundleTest(unittest.TestCase):
 def test_receiver_is_pinned_and_tampering_refused(self):
  self.assertIn("two-host-archive-receiver.py",installer.FILES)
  self.assertIn("two-host-build-adapter.py",installer.FILES)
  self.assertIn("two-host-auto-release.cjs",installer.FILES)
  with tempfile.TemporaryDirectory() as d:
   bundle=pathlib.Path(d)/"bundle";bundle.mkdir(mode=0o700)
   commit="a"*40;manifest={"commit":commit,"files":{}}
   # Disposable fixture only; real installer.setup is never invoked.
   for name in installer.FILES:
    data=("synthetic pinned "+name).encode()
    f=bundle/name;f.write_bytes(data);f.chmod(0o600)
    manifest["files"][name]=hashlib.sha256(data).hexdigest()
   (bundle/"manifest.json").write_text(json.dumps(manifest))
   installer.verify_bundle(bundle,commit)
   receiver=bundle/"two-host-archive-receiver.py";receiver.write_bytes(b"modified")
   with self.assertRaises(ValueError):installer.verify_bundle(bundle,commit)
   receiver.unlink();receiver.symlink_to(bundle/"two-host-build-adapter.py")
   with self.assertRaises(ValueError):installer.verify_bundle(bundle,commit)
 def test_existing_protected_ci_discovers_all_archive_tests(self):
  # Current CI uses these exact globs for the established protected browser
  # job on PR/default. Sparse local reviewer checkout may omit workflow file.
  p=ROOT.parent/".github/workflows/ci.yml"
  workflow=p.read_text() if p.is_file() else subprocess.check_output(["git","-C",str(ROOT.parent),"show","HEAD:.github/workflows/ci.yml"],text=True)
  self.assertIn("branches: [old-files-claude, backup]",workflow)
  self.assertIn("name: Client browser and smoke tests",workflow)
  self.assertIn("name: Two-host release policy and recovery regression tests",workflow)
  self.assertIn("node --test scripts/two-host-*.test.cjs",workflow)
  self.assertIn('for test in scripts/two-host-*.test.py; do python3 "$test"; done',workflow)
  self.assertTrue({"two-host-archive-receiver.test.py","two-host-build-adapter.test.py","two-host-archive-bundle.test.py"}.issubset({p.name for p in ROOT.glob("two-host-*.test.py")}))
  self.assertTrue({"two-host-prearchive-retry.test.cjs","two-host-auto-release.test.cjs"}.issubset({p.name for p in ROOT.glob("two-host-*.test.cjs")}))
 def test_installed_pin_not_candidate_checkout(self):
  # Review the trusted source boundary exercised by verify_bundle above. No
  # setup, launchctl, GitHub fetch or actual production path access in tests.
  source=(ROOT/"install-two-host-auto-release.py").read_text()
  self.assertIn('commit+":scripts/"+name',source)
  self.assertIn('verify_bundle(bundle,commit)',source)
  self.assertIn('for n in FILES:',source) # wrapper per-invocation hash check
  self.assertIn('if not enable:',source)
  adapter=(ROOT/"two-host-build-adapter.py").read_text()
  self.assertIn('(ROOT/"two-host-archive-receiver.py").read_text()',adapter)
if __name__=="__main__":unittest.main()

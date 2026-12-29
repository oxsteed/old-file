import importlib.util,pathlib,tempfile,unittest,json,os
p=pathlib.Path(__file__).with_name("two-host-worker-targets.py")
s=importlib.util.spec_from_file_location("worker_targets",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
OLD="ox-prod-wms-acl-worker";NEW="ox-prod-release-abcdef012345-worker"
class TestWorkerTargets(unittest.TestCase):
 def test_exact_admission(self):
  self.assertEqual(m.validate({"version":1,"current":OLD,"candidate":NEW}),(OLD,NEW))
  for x in ("127.0.0.1","ox-prod-591-pg","ox-prod-release-abcdef012345-web",OLD):
   with self.assertRaises(ValueError):m.validate({"version":1,"current":OLD,"candidate":x})
 def test_cas_and_permissions(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/"workers.json";old={"version":1,"current":OLD,"candidate":None};new={"version":1,"current":OLD,"candidate":NEW}
   p.write_text(json.dumps(old));os.chmod(p,0o600)
   m.write(p,old,new);self.assertEqual(m.read(p),new)
   with self.assertRaises(ValueError):m.write(p,old,new)
   self.assertEqual(m.read(p),new)
   os.chmod(p,0o644)
   with self.assertRaises(ValueError):m.read(p)
if __name__=="__main__":unittest.main()

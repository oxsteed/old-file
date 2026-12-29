import importlib.util,pathlib,unittest,urllib.parse as u
p=pathlib.Path(__file__).with_name("two-host-mac-runtime.py")
s=importlib.util.spec_from_file_location("mac",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
B={"sha":"a"*40,"digest":"sha256:"+"b"*64,"registryRef":"fixture"}
RAW=b"DATABASE_URL=postgresql://app:fake%40pass@cloud-db:5432/oxsteed_db\nWMS_OPERATOR_DATABASE_URL=postgresql://oxsteed_wms_operator:fake@cloud-db:5432/oxsteed_db\nWMS_CLIENT_DATABASE_URL=postgresql://oxsteed_wms_client:fake@cloud-db:5432/oxsteed_db\nREDIS_URL=redis://:fake@redis:6379/0\nWMS_RUNTIME_ENABLED=false\nBACKGROUND_READINESS_FALLBACK_URL=http://old:5000/ready\n"
class TestMacRuntime(unittest.TestCase):
 def test_rewrites_all_scoped_urls_and_forces_web_only(self):
  data=dict(x.split("=",1) for x in m.rewrite_env(RAW,B).decode().splitlines())
  for key in ("DATABASE_URL","WMS_OPERATOR_DATABASE_URL","WMS_CLIENT_DATABASE_URL"):
   d=u.urlsplit(data[key]);self.assertEqual((d.hostname,d.port,d.path),("cloud-pg",55202,"/oxsteed_db"))
  self.assertEqual(u.urlsplit(data["DATABASE_URL"]).password,"fake%40pass")
  self.assertEqual(data["REDIS_URL"],"redis://:fake@cloud-redis:55203/0")
  self.assertEqual(data["WMS_RUNTIME_ENABLED"],"false")
  self.assertEqual(data["OXSTEED_RUNTIME_ROLE"],"web")
  self.assertEqual(data["OXSTEED_MANAGED_WORKER"],"false")
  self.assertEqual(data["BACKGROUND_READINESS_URL"],"http://cloud-bg:55206/ready")
  self.assertNotIn("BACKGROUND_READINESS_FALLBACK_URL",data)
 def test_refuses_other_db_or_duplicate_or_wrong_role(self):
  for raw in [RAW.replace(b"oxsteed_wms_client:fake@cloud-db",b"oxsteed_wms_client:fake@other-db"),
              RAW.replace(b"oxsteed_wms_client:fake",b"app:fake"),
              RAW+b"WMS_RUNTIME_ENABLED=false\n",
              RAW.replace(b"WMS_RUNTIME_ENABLED=false",b"WMS_RUNTIME_ENABLED=true"),
              RAW+b"OXSTEED_USERS_CONTACT_ENCRYPTED_READS=true\n",
              RAW.replace(b"/oxsteed_db\nREDIS_URL",b"/other_db\nREDIS_URL")]:
   with self.assertRaises(ValueError):m.rewrite_env(raw,B)
if __name__=="__main__":unittest.main()

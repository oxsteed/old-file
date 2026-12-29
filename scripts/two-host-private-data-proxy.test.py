import importlib.util
import json
import os
import pathlib
import tempfile
import unittest
from unittest.mock import Mock
p = pathlib.Path(__file__).with_name("two-host-private-data-proxy.py")
s = importlib.util.spec_from_file_location("proxy", p)
m = importlib.util.module_from_spec(s)
s.loader.exec_module(m)
OLD="ox-prod-wms-acl-worker"
NEW="ox-prod-release-abcdef012345-worker"
OTHER="ox-prod-release-123456abcdef-worker"
class BrokerTest(unittest.TestCase):
    def test_no_duplicate_and_no_unadmitted_worker(self):
        ips={OLD:"172.18.0.2",NEW:"172.18.0.3",OTHER:"172.18.0.4"}
        self.assertIsNone(m.select_worker(ips,(OLD,NEW),lambda a:True))
        self.assertEqual(m.select_worker(ips,(OLD,NEW),lambda a:a.endswith(".3")),"172.18.0.3")
        self.assertIsNone(m.select_worker(ips,(OLD,NEW),lambda a:a.endswith(".4")))
        self.assertIsNone(m.select_worker(ips,(),lambda a:True))
        self.assertEqual(m.select_worker(ips,(OLD,),lambda a:True),"172.18.0.2")
    def test_bad_admission_fails_closed(self):
        with tempfile.TemporaryDirectory() as d:
            path=pathlib.Path(d)/"workers.json"
            self.assertEqual(m.admitted(path),())
            path.write_text(json.dumps({"version":1,"current":OLD,"candidate":NEW}))
            os.chmod(path,0o644)
            self.assertEqual(m.admitted(path),())
            os.chmod(path,0o600)
            self.assertEqual(m.admitted(path),(OLD,NEW))
            path.write_text("malformed")
            self.assertEqual(m.admitted(path),())
    def test_inspect_exact_network_and_name(self):
        def row(name, network, address, running=True):
            return {"Name":"/"+name,"State":{"Running":running},"NetworkSettings":{"Networks":{network:{"IPAddress":address}}}}
        run=Mock(side_effect=[f"{OLD}\n{NEW}\n{OTHER}\n",json.dumps([
            row(OLD,m.NET,"172.18.0.2"),row(NEW,"wrong-network","172.18.0.3"),
            row(OTHER,m.NET,"172.18.0.4")])])
        self.assertEqual(m.resolve({OLD,NEW},run=run),{OLD:"172.18.0.2"})
        self.assertNotIn(OTHER,run.call_args.args[0])
    def test_data_service_map_unchanged(self):
        self.assertEqual(m.TARGETS,{55202:("ox-prod-591-pg",5432),55203:("ox-prod-591-redis",6379),55204:(None,5000),55205:("ox-prod-591-clam",3310)})
if __name__=="__main__":
    unittest.main()

#!/usr/bin/env python3
"""Pure Git-source checks only; native hosted replay is independent."""
import importlib.util
import os
import re
import unittest
from collections import Counter
from pathlib import Path

spec=importlib.util.spec_from_file_location('catalog_history',Path(__file__).with_name('migration-baseline-catalog-history.py'))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class CatalogHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo=Path(os.environ.get('CATALOG_HISTORY_TEST_REPO',Path.cwd()))
        cls.raw=m.sources(cls.repo)
        cls.plan=m.derive(cls.raw)

    def test_pinned_source_exact_cohorts_and_natural_key(self):
        rows=self.plan
        self.assertEqual(len(rows),1214)
        self.assertEqual(Counter(x[2] for x in rows),m.BY_TYPE)
        self.assertEqual(Counter(x[1] for x in rows),m.PHASE_COUNTS)
        self.assertEqual(Counter(x[4] for x in rows),{'planned':21,'live':1193})
        self.assertEqual(len({(x[2],x[3]) for x in rows}),1214)
        self.assertEqual({x[1] for x in rows if x[4]=='planned'},{415})
        self.assertNotIn(3,{x[0] for x in rows}) # 390 empty tools at 414
        self.assertEqual(sorted(rows,key=lambda x:(x[0],x[3])),list(rows))
        self.assertEqual(len({x[0] for x in rows}),13)
        self.assertEqual(max(x[0] for x in rows),14)

    def test_refuses_missing_or_changed_source(self):
        for name in ['375_direct_portal.sql','414_direct_catalog_lifecycle.sql','525_direct_catalog_1000_services.sql','589_direct_catalog_availability_capacity.sql']:
            clone=dict(self.raw);clone[name]+=b'\n'
            with self.assertRaisesRegex(ValueError,'historical source bytes differ'):m.derive(clone)
        clone=dict(self.raw);del clone['612_direct_catalog_remaining_skills.sql']
        with self.assertRaisesRegex(ValueError,'source inventory mismatch'):m.derive(clone)

    def test_single_natural_key_insert_and_no_fabricated_operational_evidence(self):
        sql=m.emit(self.plan)
        self.assertEqual(sql.count('INSERT INTO public.catalog_status_history'),1)
        self.assertIn('JOIN items i ON i.item_type=e.item_type AND i.slug=e.slug',sql)
        self.assertIn('ORDER BY e.ordinal,e.slug COLLATE "C"',sql)
        self.assertIn('SELECT e.item_type,i.item_id,NULL,e.to_status,NULL,e.reason',sql)
        self.assertIn('history target is not empty',sql)
        self.assertIn('last_value=1 AND is_called=FALSE',sql)
        self.assertIn('last_value=1214 AND is_called',sql)
        self.assertNotRegex(sql,r'(?i)\bON CONFLICT\b|\bSETVAL\b|\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b')
        # No explicit id or changed_at assignment; these are native generated
        # values whose equivalence is checked separately after constraints.
        self.assertIn('(item_type,item_id,from_status,to_status,changed_by,reason)',sql)

    def test_projection_pair_same_sql_and_strict_aggregate_gate(self):
        reference=m.projection(self.plan,'reference')
        candidate=m.projection(self.plan,'candidate')
        self.assertEqual(reference.replace('-- reference synthetic','-- candidate synthetic',1),candidate)
        for key in ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','fixture_start','fixture_end','matchesExpected',
                    'EXCEPT ALL','noInboundHistoryForeignKey','confrelid=','sequenceOwned','sequenceLastValue',
                    'contiguousUniqueHistoryIds','sourceStatementOrderVerified','allActorsNull','allInitialFromNull']:
            self.assertIn(key,reference)
        self.assertNotRegex(reference,r'(?i)\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b|\bSETVAL\b')
        self.assertIn('SELECT body FROM evidence;',reference)
        with self.assertRaises(ValueError):m.projection(self.plan,'actual-production')

if __name__=='__main__':unittest.main()

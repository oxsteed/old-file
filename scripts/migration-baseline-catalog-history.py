#!/usr/bin/env python3
"""Pinned public source catalog seed history, synthetic fixture only.

No database connection, raw audit export, current row reads or migration execution.
The three CLI modes emit source-derived SQL to an independently fenced disposable
fixture. Nothing in this module authorizes loading or consolidating history.
"""
import argparse
import hashlib
import re
import subprocess
from collections import Counter
from pathlib import Path

SOURCE = '71bf50bb65499fbc973728596ff32303d1b32224'
HASHES = {
    '375_direct_portal.sql':'4be2e19bdaec8882a2c9f8a5156fcb793acad5f7f27c3422bec7ebb4e7da2e76',
    '390_direct_catalog.sql':'47a0857909493c0b6e4895f29679d9274a5e85b30113474987c03d490a8ab599',
    '414_direct_catalog_lifecycle.sql':'73b42ee368b4ffae3387e0f8d567e3d54a94b0ca1504129ee6f07e6f83e4179c',
    '415_business_launch_direct_catalog.sql':'2286c0ac86c75ba5ce47ee4f649c61322484247f00b08ddc0721c0c07ea38522',
    '523_direct_catalog_expansion.sql':'0391508c57d8936e738e6fdcdcb9a9f971d9f9e974f2d717a6474dfa75cf570a',
    '524_direct_catalog_tools.sql':'d20a037955d7efad4d3a6de9118299efae220e1bd93308940c9a3b8d94081089',
    '525_direct_catalog_1000_services.sql':'1f80e47e50bbad4df421a560733fb806c9ca2f045069be95c6b0f869e1914fa3',
    '526_direct_catalog_tools_expansion.sql':'ad2cf58e0476b1e1af7f33334f2ce1fa0088f53850ea65189ddf346098874a5c',
    '528_direct_catalog_service_coverage.sql':'bc159a5aa47788cbf3014c68544fb09115a309cd2fa07e749f00dd9a4cff6498',
    '584_direct_audit_indexes.sql':'596435d5b607bdd1b21816957937fc5f72bb3a62d96bed8707a57592d8a5b538',
    '589_direct_catalog_availability_capacity.sql':'297c82068b0ffe9622857b2f55eb70aafbbda977739bc07dfdc285c41de3bc21',
    '610b_direct_catalog_categories_operational_columns.sql':'9cbbeabc56a66d01a1e10e07ff349ece904b39243a92143e1aa1567644339c58',
    '611_direct_catalog_everyday_services.sql':'f3b8bfe2c02df7e9eb4bc78f07b36c55140ec980ea6c95d5726bfd3905c30a68',
    '612_direct_catalog_remaining_skills.sql':'248862e579fb863880e17ef339151a7a24154d1149a8ecedbe7929b6e05e6fe8',
    '717_direct_timestamptz.sql':'bc098b5622fabc34a9c54bf4bc2079da3d3d19c64ee048bb615f037d64b99a89',
}
BY_TYPE={'category':25,'service':1117,'tool':72}
PHASE_COUNTS={414:10,415:21,523:15,524:15,525:1000,526:25,611:48,612:80}
# No untrusted SQL parsing or source substitutions. Exact pinned file bytes
# constrain these intentionally narrow list selectors.
SLUG=r'[a-z0-9]+(?:-[a-z0-9]+)*'
HISTORY = re.compile(r"INSERT\s+INTO\s+catalog_status_history\s*\([^)]*\)\s*"
                     r"SELECT\s+'(category|service|tool)'\s*,\s*(?:\w+\.)?id\s*,\s*NULL\s*,\s*"
                     r"(lifecycle_status|'live')\s*,\s*NULL\s*,\s*'([^']+)'\s*"
                     r"FROM\s+(direct_catalog_categories|direct_catalog_services|direct_catalog_tools|inserted)(.*?);",
                     re.S | re.I)

def require(ok,msg):
    if not ok:
        raise ValueError(msg)

def git(repo,*args):
    return subprocess.check_output(['git','-C',str(repo),*args],stderr=subprocess.DEVNULL)

def sources(repo):
    out={n: git(repo,'show',f'{SOURCE}:server/migrations/{n}') for n in HASHES}
    # Repository-level source search is a conservative lexical tripwire, not
    # a whole catalog/foreign-key proof. Actual pg_constraint checked below.
    def refs(pattern,literal=False):
        args=['grep','-l']
        if literal:args+=['-F']
        else:args+=['-i','-E']
        args+=[pattern,SOURCE,'--','server/migrations']
        p=subprocess.run(['git','-C',str(repo),*args],capture_output=True,text=True)
        require(p.returncode in (0,1),'source reference census failed')
        return {x.rsplit('/',1)[-1] for x in p.stdout.splitlines()}
    expected_history={name for name in HASHES if name.startswith(('414_','415_','523_','524_','525_','526_','584_','611_','612_'))}
    require(refs('catalog_status_history',True)==expected_history,'unreviewed history source occurrence')
    require(not refs(r'REFERENCES[[:space:]]+(public\.)?catalog_status_history[[:space:]]*\('),'source inbound FK candidate')
    # Detect any new catalog natural-key mutation source and profile-tool
    # source occurrence; audited 528/589/610b modify non-key columns only.
    expected_catalog={name for name in HASHES if name.startswith(('390_','414_','415_','523_','524_','525_','526_','528_','589_','610b_','611_','612_'))}
    require(refs(r'(INSERT[[:space:]]+INTO|UPDATE|DELETE[[:space:]]+FROM)[[:space:]]+(public\.)?direct_catalog_(categories|services|tools)')==expected_catalog,'unreviewed catalog DML source')
    require(refs('direct_service_profiles',True)=={n for n in HASHES if n.startswith(('375_','390_','589_','717_'))},'unreviewed legacy profile source')
    return out

def checked(raw):
    require(set(raw)==set(HASHES),'source inventory mismatch')
    for filename,digest in HASHES.items():
        require(hashlib.sha256(raw[filename]).hexdigest()==digest,'historical source bytes differ: '+filename)
    return {int(n.split('_',1)[0].rstrip('b')): raw[n].decode('utf-8') for n in HASHES}

def unique(slugs):
    require(all(re.fullmatch(SLUG,s) for s in slugs) and len(slugs)==len(set(slugs)),'duplicate or invalid catalog natural key')
    return set(slugs)

def tuple_slugs(text,paired):
    pat=rf"(?m)^\s*\(\s*'({SLUG})'\s*,\s*'({SLUG})'\s*,"
    if paired:
        pairs=re.findall(pat,text)
        require(pairs,'missing catalog source tuple list')
        return pairs
    values=re.findall(rf"(?m)^\s*\(\s*'({SLUG})'\s*,",text)
    require(values,'missing category source tuple list')
    return values

def cte_blocks(s):
    # End the exact CTE at its paired parentheses, skipping SQL literals
    # (including doubled apostrophes) and line comments. No dollar/nested
    # comment syntax appears in the hash-pinned VALUES definitions.
    for m in re.finditer(r'(?m)^WITH seeded\([^\n]*\) AS \(',s):
        start=m.end()-1; i=start+1; depth=1; quoted=False
        while i<len(s):
            ch=s[i]
            if quoted:
                if ch=="'" and s[i:i+2]=="''":i+=2;continue
                if ch=="'":quoted=False
            elif s[i:i+2]=='--':
                n=s.find('\n',i); require(n!=-1,'truncated SQL comment');i=n
            elif ch=="'":quoted=True
            elif ch=='(':depth+=1
            elif ch==')':
                depth-=1
                if depth==0:
                    yield s[start+1:i];break
            i+=1
        else: raise ValueError('unterminated source CTE')

def categories(s):
    m=re.search(r'INSERT INTO direct_catalog_categories\s*\([^)]*\)\s*VALUES(.*?)ON CONFLICT',s,re.S)
    require(m,'category seed shape changed')
    return unique(tuple_slugs(m.group(1),False))

def inline_services(s):
    m=re.search(r'JOIN \(VALUES(.*?)\) AS v\(category_slug, slug,',s,re.S)
    require(m,'inline service seed shape changed')
    return tuple_slugs(m.group(1),True)

def explicit_filter(tail):
    m=re.search(r'\bslug\s+IN\s*\((.*?)\)\s+AND NOT EXISTS',tail,re.S|re.I)
    require(m,'history cohort slug filter missing')
    return unique(re.findall(r"'([^']+)'",m.group(1)))

def derive(raw):
    s=checked(raw)
    require("tools JSONB NOT NULL DEFAULT '[]'::jsonb" in s[375],'historical empty legacy tool assumption changed')
    # Exact profile occurrence census, above, plus positive SQL hash pin
    # proves 390/589 SELECT FROM the sole default-empty tools array; no
    # existing deployed user/tool data is modeled.
    have={k:set() for k in BY_TYPE}; plan=[]; sites=set(); ordinal=0
    def add(kind,keys):
        require(not have[kind].intersection(keys),'unexpected historical catalog conflict')
        have[kind].update(keys)
    def add_pairs(kind,pairs):
        require(all(c in have['category'] for c,_ in pairs),'unresolved historical category link')
        keys=unique([x for _,x in pairs]);add(kind,keys);return keys
    def history(phase,cohorts):
        nonlocal ordinal
        defs=list(HISTORY.finditer(s[phase]))
        require(len(defs)==len(cohorts),'history statement shape/count differs')
        for m,(kind,keys,state,mode) in zip(defs,cohorts):
            ordinal+=1; require(m.group(1)==kind,'history type mismatch')
            require(m.group(3)!='','history reason missing')
            require(m.group(2)==state or (m.group(2)=='lifecycle_status' and mode in ('legacy','scope')),'history state mismatch')
            if mode=='scope':
                require(explicit_filter(m.group(5))==keys,'history source filter and inserted cohort differ')
            elif mode=='inserted':
                require(m.group(4)=='inserted','CTE return provenance mismatch')
            elif mode=='legacy':
                require(m.group(4)!='inserted' and 'NOT EXISTS' in m.group(5),'legacy history selection mismatch')
            require(keys<=have[kind],'history candidate has no historical item')
            for slug in sorted(keys):
                require((kind,slug) not in sites,'duplicate initial lifecycle row')
                sites.add((kind,slug))
                plan.append((ordinal,phase,kind,slug,state.strip("'"),m.group(3)))
    a=categories(s[390]);add('category',a)
    b=add_pairs('service',inline_services(s[390]))
    require(len(a)==5 and len(b)==5 and "v.sort_order, TRUE" in s[390],'legacy live seed shape changed')
    history(414,[('category',a,"'live'",'legacy'),('service',b,"'live'",'legacy'),('tool',set(),"'live'",'legacy')])
    a=categories(s[415]);add('category',a);b=add_pairs('service',inline_services(s[415]))
    require(len(a)==4 and len(b)==17 and "TRUE, FALSE, 'planned'" in s[415],'planned business seed shape changed')
    history(415,[('category',a,"'planned'",'scope'),('service',b,"'planned'",'scope')])
    def pairs(phase,index=0):
        return tuple_slugs(list(cte_blocks(s[phase]))[index],True)
    b=add_pairs('service',pairs(523));require(len(b)==15,'523 cohort mismatch')
    history(523,[('service',b,"'live'",'scope')])
    t=add_pairs('tool',pairs(524));require(len(t)==15,'524 cohort mismatch')
    history(524,[('tool',t,"'live'",'scope')])
    b=add_pairs('service',pairs(525));require(len(b)==1000,'525 cohort mismatch')
    history(525,[('service',b,"'live'",'inserted')])
    t=add_pairs('tool',pairs(526));require(len(t)==25,'526 cohort mismatch')
    history(526,[('tool',t,"'live'",'inserted')])
    # 589 legacy profile tool SELECT is empty (375 immutable singleton default).
    a=categories(s[611]);add('category',a);b=add_pairs('service',pairs(611))
    require(len(a)==8 and len(b)==40,'611 cohort mismatch')
    history(611,[('category',a,"'live'",'scope'),('service',b,"'live'",'scope')])
    a=categories(s[612]);add('category',a);b=add_pairs('service',pairs(612))
    t=add_pairs('tool',pairs(612,1))
    require(len(a)==8 and len(b)==40 and len(t)==32,'612 cohort mismatch')
    history(612,[('tool',t,"'live'",'inserted'),('category',a,"'live'",'scope'),('service',b,"'live'",'scope')])
    require(len(plan)==1214 and {k:len(v) for k,v in have.items()}==BY_TYPE,'catalog cohort count mismatch')
    require(Counter(x[1] for x in plan)==PHASE_COUNTS,'historical phase totals mismatch')
    require(sites=={(k,slug) for k,keys in have.items() for slug in keys},'history coverage mismatch')
    return tuple(plan)

def q(text):
    return "'"+text.replace("'","''")+"'"

def expected_sql(plan):
    return "expected(ordinal,phase,item_type,slug,to_status,reason) AS (VALUES\n"+",\n".join(
        f"({ordn},{phase},{q(kind)},{q(slug)},{q(status)},{q(reason)})" for ordn,phase,kind,slug,status,reason in plan)+"\n)"
def item_sql():
    return """items(item_type,slug,item_id) AS (
 SELECT 'category'::text,slug::text,id FROM ONLY public.direct_catalog_categories
 UNION ALL SELECT 'service',slug,id FROM ONLY public.direct_catalog_services
 UNION ALL SELECT 'tool',slug,id FROM ONLY public.direct_catalog_tools
)"""
def emit(plan):
    return """-- SOURCE-DERIVED SYNTHETIC FRESH BASELINE ONLY. No historical clock, actor, or ID is fabricated.
-- Caller must already have isolated empty target and seed all exact catalog rows.
DO $catalog_history$
DECLARE inserted_count bigint;
BEGIN
 IF EXISTS(SELECT 1 FROM ONLY public.catalog_status_history) THEN
   RAISE EXCEPTION 'catalog history target is not empty';
 END IF;
 IF NOT (SELECT last_value=1 AND is_called=FALSE FROM public.catalog_status_history_id_seq) THEN
   RAISE EXCEPTION 'catalog history sequence is not fresh';
 END IF;
 IF (SELECT count(*) FROM ONLY public.direct_catalog_categories)<>25
    OR (SELECT count(DISTINCT slug) FROM ONLY public.direct_catalog_categories)<>25
    OR (SELECT count(*) FROM ONLY public.direct_catalog_services)<>1117
    OR (SELECT count(DISTINCT slug) FROM ONLY public.direct_catalog_services)<>1117
    OR (SELECT count(*) FROM ONLY public.direct_catalog_tools)<>72
    OR (SELECT count(DISTINCT slug) FROM ONLY public.direct_catalog_tools)<>72 THEN
   RAISE EXCEPTION 'catalog target count or natural key shape differs';
 END IF;
 WITH """+expected_sql(plan)+",\n"+item_sql()+"""
 INSERT INTO public.catalog_status_history (item_type,item_id,from_status,to_status,changed_by,reason)
 SELECT e.item_type,i.item_id,NULL,e.to_status,NULL,e.reason
 FROM expected e JOIN items i ON i.item_type=e.item_type AND i.slug=e.slug
 ORDER BY e.ordinal,e.slug COLLATE "C";
 GET DIAGNOSTICS inserted_count=ROW_COUNT;
 IF inserted_count<>1214 OR NOT (SELECT last_value=1214 AND is_called FROM public.catalog_status_history_id_seq) THEN
   RAISE EXCEPTION 'catalog history cohort or sequence mismatch';
 END IF;
END;
$catalog_history$ LANGUAGE plpgsql;
"""

def projection(plan,mode):
    require(mode in ('reference','candidate'),'invalid projection mode')
    # The same deterministic projection for reference and candidate.
    # No IDs, raw timestamps, contacts, row reasons or values are returned.
    return f"""-- {mode} synthetic-only source-normalized lifecycle evidence, after post-data constraints.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog;
SET LOCAL TimeZone='UTC';
WITH {expected_sql(plan)},
{item_sql()},
actual AS (
 SELECT h.id,h.item_type,i.slug,h.from_status,h.to_status,(h.changed_by IS NULL) AS actor_null,
        h.reason,h.changed_at,e.ordinal
 FROM ONLY public.catalog_status_history h
 LEFT JOIN items i ON i.item_type=h.item_type AND i.item_id=h.item_id
 LEFT JOIN expected e ON e.item_type=h.item_type AND e.slug=i.slug
),
actual_canon AS (
 SELECT jsonb_build_array(item_type,slug,from_status,to_status,actor_null,reason) AS body FROM actual
),
expected_canon AS (
 SELECT jsonb_build_array(item_type,slug,NULL::text,to_status,TRUE,reason) AS body FROM expected
),
group_bounds AS (
 SELECT ordinal,min(id) AS lo,max(id) AS hi FROM actual GROUP BY ordinal
),
evidence AS (
 SELECT jsonb_build_object(
  'table','catalog_status_history',
  'rows',(SELECT count(*)::text FROM actual),
  'sha256',(SELECT encode(sha256(convert_to(coalesce(string_agg(body::text,E'\\n' ORDER BY body::text COLLATE "C"),''),'UTF8')),'hex') FROM actual_canon),
  'expectedSha256',(SELECT encode(sha256(convert_to(coalesce(string_agg(body::text,E'\\n' ORDER BY body::text COLLATE "C"),''),'UTF8')),'hex') FROM expected_canon),
  'matchesExpected',NOT EXISTS((SELECT body FROM actual_canon EXCEPT ALL SELECT body FROM expected_canon) UNION ALL (SELECT body FROM expected_canon EXCEPT ALL SELECT body FROM actual_canon)),
  'generatedTimestampInLocalReplay',coalesce((SELECT bool_and(changed_at IS NOT NULL AND changed_at::timestamptz>=:'fixture_start'::timestamptz AND changed_at::timestamptz<=:'fixture_end'::timestamptz) FROM actual),FALSE),
  'sourceStatementOrderVerified',NOT EXISTS(SELECT 1 FROM group_bounds a CROSS JOIN group_bounds b WHERE a.ordinal<b.ordinal AND a.hi>=b.lo)
    AND NOT EXISTS(SELECT 1 FROM actual WHERE ordinal IS NULL),
  'allActorsNull',coalesce((SELECT bool_and(actor_null) FROM actual),FALSE),
  'allInitialFromNull',coalesce((SELECT bool_and(from_status IS NULL) FROM actual),FALSE),
  'noInboundHistoryForeignKey',NOT EXISTS(SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid='public.catalog_status_history'::regclass),
  'sequenceOwned',coalesce(pg_get_serial_sequence('public.catalog_status_history','id')='public.catalog_status_history_id_seq',FALSE),
  'sequenceLastValue',(SELECT last_value::text FROM public.catalog_status_history_id_seq),
  'sequenceIsCalled',(SELECT is_called FROM public.catalog_status_history_id_seq),
  'contiguousUniqueHistoryIds',(SELECT count(*)=1214 AND count(DISTINCT id)=1214 AND min(id)=1 AND max(id)=1214 FROM actual)
 ) AS body
)
SELECT body FROM evidence;
COMMIT;
"""

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo',type=Path,default=Path.cwd())
    g=ap.add_mutually_exclusive_group(required=True)
    for opt in ('emit','reference-projection-sql','candidate-projection-sql','verify'):
        g.add_argument('--'+opt,action='store_true')
    a=ap.parse_args();plan=derive(sources(a.repo))
    if a.emit:print(emit(plan),end='')
    elif a.reference_projection_sql:print(projection(plan,'reference'),end='')
    elif a.candidate_projection_sql:print(projection(plan,'candidate'),end='')
    else:print('Source-only exact history cohorts: 1214; ordinary seed actors null; no actual database access or authorization.')
if __name__=='__main__':main()

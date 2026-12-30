#!/usr/bin/env python3
"""Generate unmounted schema-only candidate from the pinned synthetic reference.

No database/SQL execution, no seed row export, no active migration writes.
"""
import argparse, hashlib, json, pathlib, re, subprocess

SCHEMA_HASH = "d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005"
RAW_HASH = "c3d08258721a74b2cad16e843a7f1496d0dcc4362fc18d08a230d4d04621146d"
RECEIPT_HASH = "c50b06c9b7e496d15556e13bb5a3bc561990c23122db6821deef3e95ce66f686"
SOURCE = "2c44de09ce9ed4d49badb0d20fd84199bde87da7"
BOUNDARY = 4796
BLOCKS = 15918
def sha(raw):
    return hashlib.sha256(raw).hexdigest()
def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)+"\n").encode()
def checked(ok, reason):
    if not ok:
        raise ValueError(reason)
def split_schema(raw):
    checked(sha(raw)==RAW_HASH, "raw synthetic schema differs")
    a=re.findall(rb'^\\restrict ([A-Za-z0-9]+)\n',raw,re.M)
    b=re.findall(rb'^\\unrestrict ([A-Za-z0-9]+)\n',raw,re.M)
    checked(len(a)==1 and a==b, "invalid nonce")
    normalized=re.sub(rb'^\\(?:un)?restrict [A-Za-z0-9]+\n',b'',raw,flags=re.M)
    checked(sha(normalized)==SCHEMA_HASH, "normalized schema differs")
    checked(not re.search(rb'^\\',normalized,re.M),"unexpected psql command")
    markers=list(re.finditer(rb'^--\n-- Name: .*?; Type: (.*?); Schema: .*?; Owner: .*?\n--\n',normalized,re.M))
    checked(len(markers)==BLOCKS and markers[BOUNDARY].group(1)==b'CONSTRAINT',"object boundary differs")
    checked(not any(m.group(1) in {b'FK CONSTRAINT',b'INDEX',b'CONSTRAINT',b'TRIGGER',b'RULE',b'ACL'} for m in markers[:BOUNDARY]),"post-data object in pre-data")
    offsets=[0]+[m.start() for m in markers[1:]]+[len(normalized)]
    # Keep original dependency order; never split within a pg_dump object.
    cuts=[(0,BOUNDARY,5,"pre"),(BOUNDARY,BLOCKS,10,"post")]
    units=[]
    for start,end,count,phase in cuts:
        for n in range(count):
            a=start+(end-start)*n//count;b=start+(end-start)*(n+1)//count
            unit=normalized[offsets[a]:offsets[b]]
            units.append((f"{len(units)+1:02d}-{phase}-data.sql",phase,a,b,unit))
    checked(b''.join(u[4] for u in units)==normalized,"reassembly differs")
    return units
def load_plan(ref,repo):
    rows=[json.loads(line) for line in (ref/"seed-candidates.ndjson").read_text().splitlines() if line]
    checked(len(rows)==77 and all(x["schema"]=="public" for x in rows),"seed scope differs")
    checked(sha(canonical(rows))=="7d1b9710dce455d49e33b4d1a1aaf27865fa089c6175820face95a7bc525489f","seed fingerprint differs")
    history=json.loads((repo/"docs/migration-consolidation/historical-migration-inventory-1640.json").read_bytes())
    checked(history["sourceCommit"]==SOURCE and len(history["migrations"])==1640,"history differs")
    # Every match is candidate provenance only; indirect trigger/function,
    # UPDATE/DELETE, later compensating migrations require individual review.
    tables={row["table"]:[] for row in rows}
    pattern=re.compile(rb'\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|COPY|TRUNCATE(?:\s+TABLE)?)\s+(?:public\s*\.\s*)?"?([a-zA-Z_][a-zA-Z_0-9]*)\b',re.I)
    batch=subprocess.check_output(["git","-C",str(repo),"cat-file","--batch"],
        input=("\n".join(e["gitBlob"] for e in history["migrations"])+"\n").encode())
    offset=0
    for e in history["migrations"]:
        end=batch.index(b"\n",offset)
        checked(batch[offset:end]==f'{e["gitBlob"]} blob {e["bytes"]}'.encode(),"historical blob header differs")
        data=batch[end+1:end+1+e["bytes"]]
        offset=end+2+e["bytes"]
        checked(sha(data)==e["sha256"],"historical blob differs")
        matches={m.group(1).decode().lower() for m in pattern.finditer(data)}
        for table in matches.intersection(tables):
            tables[table].append(e["filename"])
    checked(offset==len(batch),"unexpected historical blob tail")
    return {"version":1,"sourceCommit":SOURCE,"reviewComplete":False,
            "seedLoadAuthorized":False,"sequenceStateVerified":False,"materializedViewPopulationVerified":False,
            "tables":[{**r,"status":"extension_reference_verify_only" if r["table"]=="spatial_ref_sys" else "source_review_required",
                       "candidateDmlFiles":tables[r["table"]]} for r in rows]}
def main():
    p=argparse.ArgumentParser();p.add_argument("reference",type=pathlib.Path);p.add_argument("repo",type=pathlib.Path);p.add_argument("output",type=pathlib.Path);args=p.parse_args()
    ref=args.reference;out=args.output
    checked(sha((ref/"reference-evidence.json").read_bytes())==RECEIPT_HASH,"receipt differs")
    receipt=json.loads((ref/"reference-evidence.json").read_bytes())
    checked(receipt["historicalApplied"]==1640 and receipt["historicalChecksumVerified"]==1640 and not receipt["baselineActivationAuthorized"],"receipt incomplete")
    checked(out.is_dir() and not any(out.iterdir()),"output must be fresh empty directory")
    (out/"schema").mkdir()
    entries=[]
    for name,phase,start,end,data in split_schema((ref/"schema.sql").read_bytes()):
        (out/"schema"/name).write_bytes(data)
        entries.append({"filename":name,"phase":phase,"firstObject":start,"nextObject":end,"bytes":len(data),"sha256":sha(data)})
    plan=load_plan(ref,args.repo)
    (out/"seed-plan.json").write_bytes(canonical(plan))
    (out/"manifest.json").write_bytes(canonical({"version":1,"kind":"unmounted-schema-only-candidate",
          "sourceCommit":SOURCE,"referenceReceiptSha256":RECEIPT_HASH,"referenceSchemaSha256":SCHEMA_HASH,
          "referenceCatalogAclSha256":receipt["catalogAclSha256"],"referenceSeedCandidateSha256":receipt["seedCandidateSha256"],
          "historicalManifestSha256":receipt["historicalManifestSha256"],
          "serverVersion":"16.16 (Ubuntu 16.16-1.pgdg24.04+1)","postgisVersion":"3.4.2",
          "preDataObjects":BOUNDARY,"totalObjects":BLOCKS,"units":entries,
          "seedPlanSha256":sha((out/"seed-plan.json").read_bytes()),"seedReviewComplete":False,
          "sequenceStateVerified":False,"materializedViewPopulationVerified":False,
          "baselineActivationAuthorized":False}))
if __name__=="__main__":
    main()

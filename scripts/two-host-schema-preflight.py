#!/usr/bin/env python3
"""Read only migration metadata and validate it with the exact candidate image."""
import json,pathlib,re,subprocess,sys
HOME=pathlib.Path.home()
SSH=["/usr/bin/ssh","-F",str(HOME/".ssh/oxsteed_gcp_build_config"),"-T","oxsteed-gcp-build-arm-01"]
SHA=re.compile(r"[a-f0-9]{40}\Z")
DIGEST=re.compile(r"sha256:[a-f0-9]{64}\Z")
def preflight(sha,image,schema):
    if not SHA.fullmatch(sha) or not DIGEST.fullmatch(image) or not isinstance(schema,int) or schema<=0:
        raise ValueError("invalid preflight inputs")
    # Only the migration tracking table; no application rows or secrets.
    sql=b"BEGIN READ ONLY; SET LOCAL statement_timeout='10s'; SELECT coalesce(json_agg(json_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::json) FROM public._migrations; COMMIT;\n"
    raw=subprocess.check_output(SSH+["sudo -n docker exec -i ox-prod-591-pg psql -X -qAt -v ON_ERROR_STOP=1 -U oxsteed -d oxsteed_db"],input=sql,stderr=subprocess.DEVNULL,timeout=20)
    rows=json.loads(raw)
    if not isinstance(rows,list) or len(rows)!=schema:
        raise ValueError("migration snapshot count mismatch")
    if len({r["filename"] for r in rows})!=schema or any(set(r)!={"filename","status","checksum"} for r in rows):
        raise ValueError("invalid migration snapshot")
    docker=["docker","--context","colima"]
    obj=json.loads(subprocess.check_output(docker+["image","inspect",image],stderr=subprocess.DEVNULL,timeout=20))[0]
    if obj["Id"]!=image or obj["Architecture"]!="arm64" or obj["Config"]["Labels"].get("org.opencontainers.image.revision")!=sha:
        raise ValueError("candidate identity mismatch")
    # Candidate cannot connect to the database or external services; it only
    # checks the migration catalog inside the pinned image against this snapshot.
    result=json.loads(subprocess.check_output(docker+["run","--rm","-i","--network","none","--pull","never","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges","--memory","192m","--cpus",".5","--pids-limit","64","--no-healthcheck","--entrypoint","node",image,"/app/server/scripts/check-web-schema-snapshot.cjs"],input=raw,stderr=subprocess.DEVNULL,timeout=90))
    if result.get("ok") is not True or result.get("appliedMigrations")!=schema:
        raise ValueError("candidate migration catalog is not compatible")
    return result
if __name__=="__main__":
    try:
        if len(sys.argv)!=4:raise ValueError("exact release, image ID and schema required")
        print(json.dumps(preflight(sys.argv[1],sys.argv[2],int(sys.argv[3]))))
    except (OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print("Candidate schema verification refused:",type(e).__name__,file=sys.stderr)
        raise SystemExit(1)

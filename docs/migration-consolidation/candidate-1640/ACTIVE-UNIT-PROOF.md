# Logical fresh unit path (synthetic proof only)

The immutable historical archive contains 1,640 SQL files and remains in
`server/migrations`. Existing and partially migrated installations continue
to use the historical chain and genuine `_migrations` records. The proposed
fresh path contains 27 exact byte-pinned units (5 pre-schema, 9 source seed,
10 post-schema, 3 verified state units). No historical ledger rows are
fabricated. Any later migration is a separate genuine tail unit.

The synthetic native fixture journals each exact unit in the same PostgreSQL
transaction, guarded by an advisory lock and the current epoch/ordinal. A
nontransactional sequence operation is intentionally treated as uncertain
on any failed or lost acknowledgement; no automatic resume is allowed. A
separate independent native schema/seed/ACL comparison must pass before the
journal can be marked complete. The journal itself is separately verified
with owner-only ACL and exact unit readback. Only its exact schema is
excluded from the original historical schema/seed projection.

The fixture then creates disposable roles and checks actual denials for
legacy writer CONNECT and app CREATE/write privileges. This is not proof that
any production role or old container image has been reconfigured. It also
executes the exact previous release Node migration entrypoint with its
unchanged dependency lock against the restricted role, then the new
legacy entrypoint as synthetic fixture owner, verifying both refusals
and unchanged journal. A single synthetic future-tail unit is executed
after full baseline proof; it adds only its genuine migration marker,
and repeat execution adds no marker. The
runtime classifier refuses legacy mode on a baseline journal and refuses
fresh mode on historical or mixed state. Unverified receipt/roles or an
incomplete journal are not ready.

The legacy runtime now checks the entire immutable archive before it connects,
uses verified SQL bytes and rejects any baseline journal under the legacy
migration lock before changing schema or metadata. Standard web preflight
uses the exact full catalog. Docker includes the pinned archive manifest.
No Docker image role provisioning, activation policy or physical archive
relocation is changed here.

The source compiler reads only the pinned filesystem archive: no Git or
Python executable required to assemble 27 units. The compiled public
catalog-history seed is byte-matched against its archived source compiler in
protected CI; source-sensitive fields remain derived only in memory. The synthetic fixture owner
name is not a production identity. The original live migration count remains
1,640 (plus any tail), until a separately approved integration is completed.
All native tests use a fresh disposable loopback-only database with no
provider credentials, no live data, and no actual network services.

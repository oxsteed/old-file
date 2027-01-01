# Conditional access application supporting documents (source only)

Exact reviewed base `da702bfba3b068b6633197000d84b41ae4b8d783`. Existing
canonical schema (migrations 20261201151132, 20261201233400,
20261227042400 and 779) already has source and three shadow metadata
columns. No active schema change or new runtime activation.

The literal STAGE/READ gates remain false. The legacy OFF original
upload/signing paths are unchanged. A future staged fresh applicant
upload refuses before reservation/provider I/O unless a separately
verified storage adapter implements conditional create and exact bounded
readback, plus independent uploads-purpose DEK material. The actual
generic storage utility currently has **no** such adapter, so flipping the
literal alone refuses, rather than using the unconditional PUT. The
existing request state/ownership/capacity lock and reservation lock
protect the source create, followed by exact source readback, canonical
row insert, purpose/AAD authenticated shadow create and exact readback
in the same transaction. Both source and shadow create use independent
exclusive durable queue reservation (ON CONFLICT DO NOTHING), never
adopting a pre-existing key. Exact encrypted body is reauthenticated
under the admitted current generation. The retained original is
intentional compatibility, not plaintext retirement.

An unproved conditional attempt (collision, unknown ACK, rollback) keeps
its separately committed queue reservation at infinity, with the
`access-request-attachment-conditional-unverified` reason. Existing
cleanup UPSERT cannot replace this hold; the cleanup worker refuses it
even if a finite date were incorrectly supplied. Only successful staged
canonical commit converts its reservation to the existing finite
staging reason. Existing detach still queues both exact committed keys;
no new release of held objects, no automatic deletion on uncertainty,
no override of pre-existing queue records. Aged orphan sweep skips an
existing queue row. A future reviewed operator reconciliation must
prove actual object custody before releasing an unverified hold.

The existing strict reviewer download still performs the canonical
assignment/role/capability check before object access, authenticates
bounded ciphertext, rechecks current role/assignment/exact row before
releasing bytes and refuses plaintext fallback. Authorized wrapped prior
key reads are preserved. Native PG16 actual request/reviewer
service/registry/resolver with restricted synthetic LOGIN and in-memory
conditional object store proves legacy OFF, actual scope, source/shadow
collision and lost-ACK refusal, queue hold and promotion, canonical
counter rollback, strict read, wrong parent/self/foreign reviewer, role/
assignment revocation during read, tampered ciphertext, and exact
transactional detach without direct provider deletion.

Never enable this against a configured remote provider until its actual
conditional PUT semantics, bounded same-object readback, credential/
bucket scope and independently protected storage custody are proven.
No historical source adoption, actual provider objects, key operation,
retention policy or broad activation is established. Owner maintenance
backfill/rotate must separately verify historical source custody and
provide a real independent autocommit reservation connection. Native
synthetic fixture does not authorize real data/keys or releasing holds.

# Populated JSON privacy cohorts: activation sequence

This combined source revision is the typed-compatible service stage.
Media notes, guest intake and Customer360 write, strict-read and
maintenance gates remain literal OFF. The Media and Customer360 authorized
readers recognize and authenticate typed markers independently of strict mode;
guest intake keeps its canonical source and sidecar compatibility. Existing schema and legacy plaintext are preserved in
those cohorts. No activation is established by merging code or green CI.

## Evidence and scope

Owner-authorized aggregate-only production census (no identities, raw
values or keys): guest intake total=1, expected fields-array/response-object
shape=1, solo=1, business=0. Customer360 total/current model/paired=12,
health object=12, lifecycle object=8, lifecycle null=4, typed pair=0,
near-size-limit=0. These are **shape** checks, not content authentication,
actor entitlement or current-generation proof. Repeat under the intended
maintenance role and fence before conversion. Any changed counts, owner
scope, unexpected shape or unknown key stops the exact batch.

## Order and rollback

1. Finish the combined typed-compatible release gates and protected CI.
   Do not start strict Media runtime before its separate exact-one notes
   maintenance proof, actual current wrapped key, owner approval and
   compatible rollback are verified. All three flags remain OFF in this
   compatibility preparation.
2. Build and verify the combined **typed-compatible** runtime first:
   it accepts old Customer360 plaintext and authenticates valid typed
   pair markers; its legacy guest reader still understands the canonical
   source and the strict route stays OFF. Verify old applications no
   longer serve any workers/readers once in-place conversion is attempted.
   The C360 active writer must be separately available before reopening
   after conversion; OFF writer rollback remains maintenance-only.
3. During an approved single-owner maintenance window, authenticate
   current JSON key, exact schema/roles, isolated recovery/backup and
   latest shape counts; drain all old writers and workers. Use three distinct
   local owner-only maintenance artifacts, each enabling only its
   narrowly scoped exact-maintenance gate; never put either gate in a
   runtime build. No broad maintenance scanner, provider call or external
   send. Keep both batches separate and independently report receipts.
4. Media notes: owner-only exact-one conversion uses
   `server/security/mediaVerificationDetails.js` and its
   `EXACT_MAINTENANCE_ACTIVE` literal gate. Lock current ownership and
   request scope, bound requester/entity/path AAD, reject historical row-only
   markers or unknown paths, authenticate current generation plus status and
   timestamps, and commit only exact parity. Its legacy compatible writer
   remains OFF and can overwrite typed notes with plaintext on resubmit;
   keep maintenance until the separately reviewed strict writer is active.
5. Guest intake: lock parent -> source -> sidecar, require the exact one
   solo helper, current active nonerased user, matching parent scope and
   both private source values; create and authenticate both current-key
   envelopes in a single transaction with exact source/metadata parity.
   A valid receipt proves encrypted copies only. Protected mounted
   guest token/provider permissions and marker/response workflows are
   prerequisites to enabling the dual-storage writer + strict reader.
   Original fields/responses, titles and historical marker/claimed
   copies remain plaintext debt; no retirement or full protection claim.
   A rollback to a compatible writer can invalidate sidecar and needs
   fresh exact proof before resuming strict reads.
6. Customer360: lock exact 12 current model summaries and nonerased
   customer bindings, preflight the paired typed/legacy shape, apply
   existing-column in-place path replacement, enforce the existing size
   cap, authenticate both profile leaves and all operational/revision
   parity, verify all 12 current-generation pairs before committing.
   Four real lifecycle JSON nulls are preserved, not invented or treated
   as absent. Reopen only with verified typed-aware active writer and
   appropriately authorized strict reader. Old legacy runtime would expose
   markers or overwrite with plaintext, so rollback must be to a tested
   typed-compatible runtime with active writer, or remain in maintenance.
7. After owner-approved exact receipts and protected CI, start the
   reviewed scoped writer/reader revisions; verify actual authorized
   workflows and that no plaintext fallback or opaque marker leaks
   occur. Run final count/current-generation checks and encrypted recovery
   backup. Never conflate a synthetic fixture, shape count, staged
   source or current marker with complete production encryption.

The source code in this integration is strictly preparation for these
steps. The three bounded maintenance exports are still hard OFF. All
deployed grant, ownership, key, retention and actual receipt decisions
belong to the approved owner-controlled rollout.

# Redis 7 encrypted-backup transport readiness (synthetic only)

The current private Mac backup operator is not modified by this change. This
fixture proves a local restricted Unix socket alternative to a TLS-only
Redis listener. The socket is an authenticated **local Unix transport**, not
TLS and not a certificate verification substitute for network clients.

Run the disposable native fixture using a reviewed Redis 7 ARM64 image
(cached in this proof, no pull or production data):
```sh
docker run --rm -i --network none --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=32m \
  --memory 96m --cpus .5 --pids-limit 64 --entrypoint sh \
  sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe \
  -s -- /usr/local/bin/redis-server /usr/local/bin/redis-cli /usr/local/bin/redis-check-rdb \
  < server/scripts/redis-rdb-private-socket.native.sh
```

Actual cached Redis 7.4.12 passed fixture: fresh random ACL passwords, no
existing endpoints, both TCP listeners disabled, socket 0700 inside private
directory, explicit absolute executable paths, confirmed plaintext TCP
connection refusal on loopback, missing socket denial without fallback, no
valid unauthenticated or truncated RDB, dedicated authenticated replication
account with ordinary GET/SET denied, raw `redis-cli --rdb -` stream validated
by `redis-check-rdb`, independent fresh Redis restore of exact synthetic
string/list/hash states, unchanged source and immutable exported RDB hash.
Only aggregate booleans are emitted. All disposable data were tmpfs; no
production network, data, keys, volumes, or configuration were used.
Restricted ACL still gives full database RDB contents by design.

## Future operator prerequisites (not enabled by this fixture)

1. Independently inspect exact live backup and recovery executable source;
   authenticate the operator, preserve verified encrypted recovery checkpoint,
   inventory all Redis clients, confirm current Redis version and authorized
   socket consumers. Do not assume current private operator is this file.
2. Prefer an explicit socket mounted only to the approved Redis backup
   process, root/service-owned private directory and mode 0700 (or a narrower
   dedicated authorized group if separately reviewed). Add a dedicated backup
   identity with required Redis 7 replication protocol permissions only;
   confirm exact installed version actually accepts `--rdb`, cannot read
   individual keys or mutate data, and rejects invalid authentication.
   Treat that identity as full-data-read confidential. Do not rely on
   ACL key-pattern restriction to protect replicated data.
3. Pin exact source container/image ID and socket inode/path, no symlinks or
   shared writable parent, verify server process/UID, and pass credentials
   through private process memory or narrowly protected secure descriptor;
   no secrets in argv, traces, stdout, or persistent unencrypted artifacts.
   Always specify `redis-cli -s <verified-socket> --user <approved-role>
   --rdb -`; never retry using TCP, default port, plaintext URI, or extra
   password arguments. If actual Redis backup and server cannot share a
   protected local socket, implement and test TLS client hostname/CA
   verification first; Redis CLI TLS hostname verification is not proven
   by this fixture.
4. Stream raw stdout directly into the current encrypted backup pipeline;
   treat stderr as private. Check producer/encryptor exit status independently
   (pipefail), timeouts, completed ciphertext digest and encrypted manifest,
   offsite readback, then decrypt only in isolated recovery to
   `redis-check-rdb` and actual socket-only restore. A file or valid header
   alone is not backup success. Compare protected count/digest and pending
   queue semantics under the same consistent-cutover quiescence rules.
   RDB omits process-local in-flight state; the application/worker fence
   and Redis/PG ownership proofs remain separate.
5. Demonstrate current production application/worker TLS clients and all
   auxiliary clients (including the encrypted backup/restore operator)
   under dual private staged configuration first. Later close plaintext
   listener only after independent owner-approved operational readiness,
   not automatically from this source or from the synthetic fixture.
   Restore isolated from provider/worker/network; verify actual decrypted
   artifacts and sole-worker release admission before public service.

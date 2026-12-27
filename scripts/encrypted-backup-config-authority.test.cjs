'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, chmod, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { artifactPlan } = require('./backup-coolify-encrypted.cjs');
const { scopeArtifacts } = require('./encrypted-backup-lib.cjs');

test('only explicitly approved recovery config tar uses scoped container root', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'backup-authority-fixture-'));
  try {
    const docker = path.join(temp, 'synthetic-docker');
    await writeFile(docker, '#!/bin/sh\n[ "$1" = --context ] && [ "$2" = synthetic-only ] && [ "$3" = inspect ] || exit 99\necho healthy\n', {mode:0o700});
    await chmod(docker, 0o700);
    const token = path.join(temp, 'synthetic-token');
    await writeFile(token, 'synthetic only', {mode:0o600});
    const common = {dockerBin:docker, context:'synthetic-only', appDb:'fixture-app', coolifyDb:'fixture-db', pgRestoreBin:'pg_restore'};
    const full = await artifactPlan({...common,scope:'full-recovery',coolify:'fixture-coolify',tokenFile:token},scopeArtifacts('full-recovery'));
    assert.deepEqual(full[2].producers[0].args,['--context','synthetic-only','exec','--user','0','fixture-coolify','tar','-cf','-','-C','/var/www/html','.env','storage/app']);
    assert.equal(full[3].source,token);
    for (const item of full.slice(0,2)) {
      assert.equal(item.producers[0].args.includes('--user'),false);
    }
    const db = await artifactPlan({...common,scope:'databases-only'},scopeArtifacts('databases-only'));
    assert.equal(db.length,2);
    assert.equal(db.some(item=>item.producers[0].args.includes('--user')),false);
  } finally { await rm(temp,{recursive:true,force:true}); }
});

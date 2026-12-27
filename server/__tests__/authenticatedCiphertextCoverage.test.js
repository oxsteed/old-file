'use strict';
const { runOwnerAuthenticatedCoverage, _test: { census } } = require('../security/authenticatedCiphertextCoverage');
const keyring = require('../utils/encryptionKeyring');

const kek = '11'.repeat(32), legacy = '22'.repeat(32);
const fixtureKeys = keyring.generateExplicitKeyring({newKekHex:kek, oldEncryptionKeyHex:legacy});
const env = { OXSTEED_KEK:kek, ENCRYPTION_KEY:legacy, OXSTEED_DEK_KEYRING:JSON.stringify(fixtureKeys) };
const columns = [{ table:'public.fixture',column:'cipher',purpose:'identity',pkColumns:['id'],bindingColumn:'owner_id' }];
function emptyClient({badPosture=false, badPk=false, rows=[]} = {}) {
  return { query:jest.fn(async sql => {
    if (sql.includes('current_setting')) return {rows:[{isolation:'repeatable read',read_only:badPosture?'off':'on',row_security:'off'}]};
    if (sql.includes('FROM pg_class')) return {rows:[{relkind:'r',has_children:false}]};
    if (sql.includes('FROM pg_index')) return {rows:[{name:badPk?'wrong':'id'}]};
    if (sql.includes('SELECT attnotnull')) return {rows:[{attnotnull:false}]};
    if (sql.includes('FROM "public"."fixture"')) return {rows};
    return {rows:[]};
  })};
}

describe('authenticated coverage hard-off and fail-closed census', () => {
  test('hard-off owner entry before any DB connect, even with environment switches', async () => {
    const pool = {connect:jest.fn()};
    await expect(runOwnerAuthenticatedCoverage({pool})).rejects.toThrow('not enabled');
    expect(pool.connect).not.toHaveBeenCalled();
  });
  test.each([
    ['bootstrap-derived',{OXSTEED_KEK:kek}],
    ['fallback KEK',{...env,OXSTEED_KEK:undefined}],
    ['invalid wrapped keyring',{...env,OXSTEED_DEK_KEYRING:'{}'}],
    ['invalid legacy key',{...env,ENCRYPTION_KEY:'invalid'}],
    ['reused raw legacy key',{...env,OXSTEED_KEK:legacy}],
    ['duplicate generation material',{...env,OXSTEED_DEK_KEYRING:JSON.stringify([...fixtureKeys, {
      keyId:'identity-duplicate',purpose:'identity',status:'retired',
      wrapped:keyring.wrapDek(Buffer.from(kek,'hex'),'identity-duplicate','identity',keyring.loadKeyring(env).activeByPurpose.get('identity').dek),
    }])}],
    ['noncanonical wrapped tag',{...env,OXSTEED_DEK_KEYRING:JSON.stringify(fixtureKeys.map((e,i)=>i?e:{...e,wrapped:e.wrapped+'='}))}],
  ])('%s rejected before SQL', async(_title, badEnv) => {
    const db=emptyClient();
    await expect(census(db,{env:badEnv,columns})).rejects.toThrow('valid explicit wrapped');
    expect(db.query).not.toHaveBeenCalled();
  });
  test.each([{batchSize:0},{maxCells:100001},{maxValueBytes:1.2},{maxDurationMs:Infinity}])('invalid bounds rejected before SQL: %j', async limits=>{
    const db=emptyClient();
    await expect(census(db,{env,columns,limits})).rejects.toThrow('bounds');
    expect(db.query).not.toHaveBeenCalled();
  });
  test.each([{badPosture:true},{badPk:true}])('snapshot or schema drift aborts generically %j', async opts=>{
    const db=emptyClient(opts);
    await expect(census(db,{env,columns})).rejects.toThrow('no usable proof');
    expect(db.query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
  });
  test('empty table reports full scan, no storage/semantic null proof',async()=>{
    const result=await census(emptyClient(),{env,columns});
    expect(result).toMatchObject({complete:true,nonNullCurrentAuthenticated:true,allStorageProtected:false,totals:{scanned:0},columns:[{schemaAllowsNull:true,nullCoverage:'semantic-expectation-not-determined'}]});
  });
  test('required row binding missing fails even when ciphertext is otherwise valid column-only',async()=>{
    const value=keyring.encryptValue('synthetic',{purpose:'identity',table:'fixture',column:'cipher'},env);
    const result=await census(emptyClient({rows:[{id:'1',owner_id:null,ciphertext:value,oversized:false}]}),{env,columns});
    expect(result.totals).toMatchObject({scanned:1,missingBinding:1,currentAuthenticated:0});
    expect(result.nonNullCurrentAuthenticated).toBe(false);
    expect(JSON.stringify(result)).not.toContain(value);
  });
  test('DB failures never return private exception details',async()=>{
    const db=emptyClient();
    db.query.mockRejectedValueOnce(new Error('private row reference'));
    await expect(census(db,{env,columns})).rejects.toThrow(/^Authenticated coverage census failed; no usable proof$/);
  });
});

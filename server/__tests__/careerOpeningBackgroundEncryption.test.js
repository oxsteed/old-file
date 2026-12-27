'use strict';
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const bg=require('../security/careerOpeningBackground');
const maintenance=require('../security/careerOpeningBackgroundMaintenance');
const activation=require('../security/careerOpeningBackgroundActivation');
const registry=require('../security/dataClassificationRegistry.json');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const id='9007199254740993';
function row(packageValue=null,reason=''){
 return {id,bg_opening_id:id,background_check_package:packageValue,background_check_reason:reason,
 background_check_package_encrypted:bg.encode(id,bg.FIELDS[0],packageValue,env),
 background_check_reason_encrypted:bg.encode(id,bg.FIELDS[1],reason,env)};
}
test('frozen gate cannot be activated by environment; legacy scope and row unchanged',()=>{
 expect(activation).toEqual({dualWrite:false,strictRead:false});expect(Object.isFrozen(activation)).toBe(true);
 expect(bg.mode.projection('o')).toBe('o.*');expect(bg.mode.join('o')).toBe('');
 expect(bg.mode.hydrate({id,background_check_reason:'legacy'})).toEqual({id,background_check_reason:'legacy'});
 expect(()=>bg.createMode({strictRead:true})).toThrow();
 expect(()=>bg.requireKeys({ENCRYPTION_KEY:'31'.repeat(32)})).toThrow();
});
test('exact null/empty/opaque historical values, strict excludes plaintext and storage from DTO',()=>{
 const strict=bg.createMode({dualWrite:true,strictRead:true});const r=row(' Mixed/CaSe  ','');
 bg.comparePrior(r,{strict:true,env});
 expect(strict.hydrate(r,env)).toEqual({id,background_check_package:' Mixed/CaSe  ',background_check_reason:''});
 expect(strict.hydrate(row(null,null),env)).toEqual({id,background_check_package:null,background_check_reason:null});
 expect(strict.projection('o').split(', ')).not.toContain('o.background_check_package');
 expect(strict.projection('o').split(', ')).not.toContain('o.background_check_reason');
 expect(bg.NON_BACKGROUND.slice().sort()).toEqual(Object.keys(registry.tables['public.career_openings']).filter(f=>!bg.FIELDS.includes(f)).sort());
});
test('fails closed on missing, wrong row, swapped field, corrupted or disagreeing envelope',()=>{
 const r=row('pack','reason'),strict=bg.createMode({dualWrite:true,strictRead:true});
 expect(()=>strict.hydrate({...r,bg_opening_id:null},env)).toThrow();
 expect(()=>strict.hydrate({...r,id:'9007199254740994'},env)).toThrow();
 expect(()=>strict.hydrate({...r,background_check_reason_encrypted:r.background_check_package_encrypted},env)).toThrow();
 expect(()=>bg.comparePrior({...r,background_check_package:'changed'},{strict:true,env})).toThrow();
 expect(()=>bg.comparePrior({...r,background_check_reason_encrypted:'tampered'},{env})).toThrow();
 expect(()=>bg.comparePrior({id,bg_opening_id:null},{strict:true,env})).toThrow();
 expect(()=>bg.comparePrior({id,bg_opening_id:null},{env})).not.toThrow();
});
test('owner operations fail closed before any DB query when explicit keys absent',async()=>{
 const db={query:jest.fn()};
 await expect(maintenance.backfill(db,{apply:true,env:{}})).rejects.toThrow();
 await expect(maintenance.verify(db,{env:{}})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});

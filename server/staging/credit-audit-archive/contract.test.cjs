'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const prior=process.env.NODE_ENV;process.env.NODE_ENV='test';const stage=require('./contract.cjs');if(prior===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prior;
const s=stage.testOnly,{generateExplicitKeyring,wrapDek,loadKeyring}=require('../../utils/encryptionKeyring');
const make=(version='proof1')=>{const env={OXSTEED_KEK:crypto.randomBytes(32).toString('hex')};env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version}));return env;};
const env=make(),keys=s.keys(env),event={id:'9007199254740993',event_hash:'a'.repeat(64)};
test('hard off runtime; synthetic explicit keyring only',()=>{
 a(Object.values(stage.activation).every(v=>v===false));for(const k of ['archive','readArchive','retirePlaintext'])a.throws(()=>stage[k]({approved:true}),{code:'credit_audit_archive_unavailable'});
 a.throws(()=>s.keys({OXSTEED_KEK:'11'.repeat(32)}),/unavailable/);
});
test('canonical PG text round trip, exact numeric bytes and distinct null; wrong context/tamper/missing key deny',()=>{
 for(const raw of [null,'null','{"n": 9007199254740993, "d": 1.0000000000000000001}', '"雪"']){
  const c=s.seal(event,'before_state',raw,keys);a.equal(s.open(event,'before_state',c,keys),raw);
  for(const [ev,col,x,k] of [[{...event,id:'9007199254740994'},'before_state',c,keys],[{...event,event_hash:'b'.repeat(64)},'before_state',c,keys],[event,'after_state',c,keys],[event,'before_state',c.slice(0,-3)+'***',keys],[event,'before_state',c,s.keys(make('proof2'))],[event,'before_state','plaintext',keys]])a.throws(()=>s.open(ev,col,x,k),/unavailable/);
 }
});
test('KEK rewrap retains original DEK and immutable envelope; missing historical key denies',()=>{
 const c=s.seal(event,'metadata','{"n": 1}',keys),old=loadKeyring(env),fresh=make('proof2'),newKek=Buffer.from(fresh.OXSTEED_KEK,'hex');
 const entries=JSON.parse(fresh.OXSTEED_DEK_KEYRING);for(const r of old.keys.values())entries.push({keyId:r.keyId,purpose:r.purpose,status:'retired',wrapped:wrapDek(newKek,r.keyId,r.purpose,r.dek)});
 const recovered=s.keys({...fresh,OXSTEED_DEK_KEYRING:JSON.stringify(entries)});
 a.equal(s.open(event,'metadata',c,recovered),'{"n": 1}');a.throws(()=>s.open(event,'metadata',c,s.keys(fresh)),/unavailable/);
});

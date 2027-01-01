'use strict';
const crypto=require('node:crypto');
const verify=require('../../services/verifyCrypto');
const ENABLED=false;
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail=()=>Object.assign(Error('Printed pickup proof unavailable'),{code:'printed_pickup_proof_unavailable'});
const need=x=>{if(!x)throw fail();};
function createFixture(db,key){
 // No runtime configuration/credentials. New distinct key supplied only by
 // isolated synthetic harness; cannot reuse payment or recovery PIN.
 need(process.env.NODE_ENV==='test'&&Buffer.isBuffer(key)&&key.length===32&&typeof db?.query==='function');
 const digest=(ship,challenge,pin)=>crypto.createHmac('sha256',key).update(JSON.stringify(['station-printed-pickup-v1',ship,challenge,pin])).digest();
 async function issue({shipmentId,credentialId}){
  need(id.test(shipmentId)&&id.test(credentialId));
  const challengeId=crypto.randomUUID(),pin=String(crypto.randomInt(100000,1000000));
  const {rows:[r]}=await db.query('SELECT station_printed_pickup_proof.issue($1,$2,$3,$4) ok',
    [shipmentId,credentialId,challengeId,digest(shipmentId,challengeId,pin)]);
  need(r?.ok===true);
  // Returned only to the authenticated recipient in a future no-store print
  // surface. No raw credential, identity, PIN or witness in operator output.
  return {challengeId,pin};
 }
 async function consume({shipmentId,challengeId,token,pin}){
  need(id.test(shipmentId)&&id.test(challengeId)&&typeof token==='string'&&token.length<=2048
   &&typeof pin==='string'&&/^[0-9]{6}$/.test(pin));
  const v=verify.verifyCredentialToken(token),p=v.payload;
  need(v.valid&&p?.iss==='oxsteed-verify'&&p.kind==='printed_card'&&p.entity==='person'&&p.notGovernmentId===true
    &&id.test(p.jti)&&verify.isValidOxsteedId(p.sub)&&Number.isInteger(p.tier)&&p.tier>=1&&p.tier<=3
    &&typeof p.exp==='string'&&Number.isFinite(Date.parse(p.exp)));
  const {rows:[r]}=await db.query('SELECT station_printed_pickup_proof.consume($1,$2,$3,$4,$5,$6,$7) ok',
    [shipmentId,p.jti,challengeId,digest(shipmentId,challengeId,pin),p.sub,p.tier,p.exp]);
  // Verified identity challenge only: explicitly not a parcel release,
  // payment, depositor return or transferable authorization.
  return Object.freeze({verified:r?.ok===true,releaseAuthorized:false});
 }
 async function revoke({shipmentId,challengeId}){
  need(id.test(shipmentId)&&id.test(challengeId));
  const {rows:[r]}=await db.query('SELECT station_printed_pickup_proof.revoke($1,$2) ok',[shipmentId,challengeId]);
  return {revoked:r?.ok===true};
 }
 return {issue,consume,revoke};
}
module.exports=Object.freeze({ENABLED,create:()=>{throw fail();},...(process.env.NODE_ENV==='test'?{testOnly:{createFixture}}:{})});

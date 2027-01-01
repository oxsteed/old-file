'use strict';

// All users.otp_code issuers and consumers must select this together, after
// an independently verified 15-minute old-credential/old-process drain.
// No request, environment, or owner override can activate this source gate.
const ENABLED=false;
const crypto=require('node:crypto');
const {isPracticeMode}=require('../practice/runtime');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GENERATION=/^(0|[1-9][0-9]{0,18})$/;
const PLACEHOLDER='00000000-0000-4000-8000-000000000001';
const EMAIL='email_verification';
const CONTACT='verified_contact';
const admitted=new WeakSet();
const eligible=` AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL AND is_internal_contact_domain IS FALSE
 AND is_restricted IS NOT TRUE AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until<=NOW()))`;
function enabled(){return ENABLED;}
function intent(req){
  if(req.body?.type===EMAIL)return EMAIL;
  if(req.body?.type===undefined)return CONTACT;
  return null;
}
function ordinaryActor(req){
  const u=req.user;
  if(isPracticeMode()||!u||typeof u.id!=='string'||!UUID.test(u.id)||u.id===PLACEHOLDER||
     req.isImpersonated||req.impersonatedBy!=null||req.impersonationJti!=null||
     u.internal_access_id!=null||u.internal_access_route!=null||u.practice_world_id!=null||u.practice_persona!=null)return null;
  return u.id;
}
function guardTyped(authenticate){
  return (req,res,next)=>{
    if(!enabled()||intent(req)!==EMAIL)return next();
    return authenticate(req,res,err=>{
      if(err)return next(err);
      if(!ordinaryActor(req))return res.status(403).json({error:'Permission denied'});
      admitted.add(req);return next();
    });
  };
}
function typedActor(req){return admitted.has(req)?ordinaryActor(req):null;}
function statePredicate(purpose){
  if(purpose===EMAIL)return ' AND email_verified IS NOT TRUE'+eligible;
  if(purpose===CONTACT)return ' AND email_verified IS TRUE'+eligible;
  throw Error('users OTP purpose unavailable');
}
function canonicalEmailAllowed(email){return typeof email==='string'&&!!email.trim()&&!email.trim().toLowerCase().endsWith('@oxsteed.internal');}
function stateMatches(purpose,row){
  return row.id!==PLACEHOLDER&&canonicalEmailAllowed(row.email)&&
    (purpose===EMAIL ? row.email_verified!==true : purpose===CONTACT && row.email_verified===true);
}
function requestAllowed(req,purpose){
  if(isPracticeMode())return false;
  if(purpose===EMAIL)return !!typedActor(req) &&
    (req.body?.channel===undefined||req.body.channel==='email')&&req.body?.phone===undefined;
  return purpose===CONTACT && req.body?.type===undefined;
}
function verifyAllowed(req,purpose){
  if(isPracticeMode())return false;
  if(purpose===EMAIL)return !!typedActor(req) &&
    (req.body?.channel===undefined||req.body.channel==='email')&&req.body?.phone===undefined;
  return purpose===CONTACT && req.body?.type===undefined;
}
function channelAllowed(purpose,channel){
  return purpose===EMAIL?channel==='email':purpose===CONTACT&&['email','sms'].includes(channel);
}
function prefix(purpose,channel){
  if(!channelAllowed(purpose,channel))throw Error('users OTP purpose unavailable');
  return purpose===EMAIL?'ev1.e.':channel==='email'?'vc1.e.':'vc1.s.';
}
function validContext(userId,generation){
  return typeof userId==='string'&&UUID.test(userId)&&typeof generation==='string'&&GENERATION.test(generation)&&BigInt(generation)<=9223372036854775807n;
}
function encode({purpose,channel,userId,generation,otp},secret){
  if(!validContext(userId,generation)||typeof otp!=='string'||!/^[0-9]{6}$/.test(otp)||typeof secret!=='string'||!secret)throw Error('users OTP purpose unavailable');
  const mac=crypto.createHmac('sha256',secret).update(JSON.stringify(['oxsteed-users-otp-v1',purpose,channel,userId,generation,otp])).digest('hex');
  return prefix(purpose,channel)+mac;
}
function parse(stored){
  if(typeof stored!=='string')return null;
  const m=/^(ev1\.e\.|vc1\.e\.|vc1\.s\.)([0-9a-f]{64})$/.exec(stored);
  if(!m)return null;
  return Object.freeze({purpose:m[1]==='ev1.e.'?EMAIL:CONTACT,channel:m[1]==='vc1.s.'?'sms':'email'});
}
function storedMatches(stored,purpose,channel){
  const v=parse(stored);return !!v&&v.purpose===purpose&&(channel===undefined||v.channel===channel);
}
function incoming(stored,purpose,userId,generation,otp,secret){
  const form=parse(stored);
  if(!form||form.purpose!==purpose||typeof otp!=='string'||!/^[0-9]{6}$/.test(otp))return '';
  try{return encode({...form,userId,generation,otp},secret);}catch(_){return '';}
}
module.exports=Object.freeze({enabled,intent,canonicalEmailAllowed,ordinaryActor,guardTyped,typedActor,statePredicate,stateMatches,requestAllowed,verifyAllowed,eligible,encode,parse,storedMatches,incoming,EMAIL,CONTACT});

'use strict';
const {encryptedWrites}=require('./userContactWriteActivation');
const {encryptedReads}=require('./userContactReadActivation');
const {keyringStatus,validateKeyringOrThrow,bootstrapKeyId}=require('../utils/encryptionKeyring');
const {blindIndexKeySource}=require('../utils/blindIndex');

const FIELDS=Object.freeze({
  email:'is_internal_contact_domain',
  phone:'contact_phone_us_shape',
});
function derivedContactMetadata(field,value){
  if(field==='email')return value==null?null:String(value).toLowerCase().endsWith('@oxsteed.internal');
  if(field==='phone')return /^\+1[0-9]{10}$/.test(String(value??'').replace(/[^0-9+]/g,''));
  throw Error('Unknown canonical contact field');
}
function createUserContactWriteMode({encrypted=false,strictReads=false}={}){
  if(encrypted&&!strictReads)throw Error('Encrypted-only contact writes require strict contact reads');
  const field=(name)=>{
    if(!Object.hasOwn(FIELDS,name))throw Error('Unknown canonical contact field');
    return encrypted?FIELDS[name]:name;
  };
  const value=(contact,name)=>{
    if(!Object.hasOwn(FIELDS,name)||!Object.hasOwn(contact||{},name))throw Error('Missing canonical contact writer value');
    return encrypted?derivedContactMetadata(name,contact[name]):contact[name];
  };
  return Object.freeze({
    encrypted,
    field,value,
    // Existing conditional updates use NULL as "keep previous", not clear.
    optionalPhone:contact=>contact?.phone==null?null:value(contact,'phone'),
    choose:(legacy,strict)=>encrypted?strict:legacy,
    extra:(values)=>encrypted?values:[],
  });
}
function requireExplicitContactWriterKeys(env=process.env) {
  const status=keyringStatus(env);
  if(!status.configured||status.mode!=='explicit-wrapped'||status.kekSource!=='OXSTEED_KEK'
     ||typeof status.activeKeyIds?.contact!=='string'||status.activeKeyIds.contact===bootstrapKeyId('contact')
     ||blindIndexKeySource(env)!=='dedicated')throw Error('Encrypted-only contact writes require explicit owner contact keys');
  validateKeyringOrThrow(env);
  return {mode:status.mode,kekSource:status.kekSource,contactKeyId:status.activeKeyIds.contact,blindIndexKeySource:'dedicated'};
}
if(encryptedWrites)requireExplicitContactWriterKeys();
const contactWrite=createUserContactWriteMode({encrypted:encryptedWrites,strictReads:encryptedReads});
module.exports={contactWrite,createUserContactWriteMode,derivedContactMetadata,requireExplicitContactWriterKeys};

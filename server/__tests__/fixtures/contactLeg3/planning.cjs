'use strict';

// Historical #1487 metadata/key design, fixture-only. No runtime imports of
// this module. Never a writer, operator proof, activation switch or SQL API.
const {keyringStatus,validateKeyringOrThrow,bootstrapKeyId}=require('../../../utils/encryptionKeyring');
const {blindIndexKeySource}=require('../../../utils/blindIndex');
const {createUserContactReader}=require('../../../security/userContactRead');

const plannedWriterActivation=Object.freeze({encryptedWrites:false});
const FIELDS=Object.freeze({email:'is_internal_contact_domain',phone:'contact_phone_us_shape'});

function derivedContactMetadata(field,input) {
  if(field==='email')return input==null?null:String(input).toLowerCase().endsWith('@oxsteed.internal');
  if(field==='phone')return /^\+1[0-9]{10}$/.test(String(input??'').replace(/[^0-9+]/g,''));
  throw Error('Unknown canonical contact field');
}

// Projections only for explicit synthetic fixtures. No process.env, SQL,
// runtime import or writer. Absence and false are intentionally distinct.
function createFixtureWriteProjection({encrypted=false,strictReads=false}={}) {
  if(typeof encrypted!=='boolean'||typeof strictReads!=='boolean'||(encrypted&&!strictReads))
    throw Error('Fixture encrypted-only projection requires strict reads');
  const field=name=>{
    if(!Object.hasOwn(FIELDS,name))throw Error('Unknown canonical contact field');
    return encrypted?FIELDS[name]:name;
  };
  const value=(contact,name)=>{
    if(!Object.hasOwn(FIELDS,name)||!Object.hasOwn(contact||{},name))
      throw Error('Missing canonical contact writer value');
    return encrypted?derivedContactMetadata(name,contact[name]):contact[name];
  };
  return Object.freeze({encrypted,field,value,
    optionalPhone:contact=>contact?.phone==null?null:value(contact,'phone')});
}

// Distinguish continuity wrap (old active ID retained) from a future contact
// DEK/index posture; success still cannot authorize any operation.
function fixtureKeyPosture(env) {
  if(!env||typeof env!=='object')throw Error('Explicit fixture environment required');
  const status=keyringStatus(env);
  if(!status.configured||status.mode!=='explicit-wrapped'||status.kekSource!=='OXSTEED_KEK'
    ||typeof status.activeKeyIds?.contact!=='string'||status.activeKeyIds.contact===bootstrapKeyId('contact')
    ||blindIndexKeySource(env)!=='dedicated')throw Error('Future explicit contact posture not established');
  validateKeyringOrThrow(env);
  return Object.freeze({syntheticOnly:true,productionReady:false,encryptionActivationAuthorized:false});
}

// Isolated tuple projection, not a sweep or count-completeness assertion.
// Check the exact current reader's keyed row-AAD+BI proof, not plaintext
// equality alone. No actual row identifiers/values are returned.
function fixtureTupleMatches(row,env) {
  try {
    if(!row||!env||typeof env!=='object'||row.deleted_at!==null||
        !Object.hasOwn(row,'email')||!Object.hasOwn(row,'phone'))return false;
    const reader=createUserContactReader({encrypted:true,env});
    const contact=reader.hydrate(row,['email','phone']);
    return contact.email===row.email&&contact.phone===row.phone&&
      row.is_internal_contact_domain===derivedContactMetadata('email',contact.email)&&
      row.contact_phone_us_shape===derivedContactMetadata('phone',contact.phone);
  } catch {return false;}
}
module.exports={plannedWriterActivation,derivedContactMetadata,createFixtureWriteProjection,fixtureKeyPosture,fixtureTupleMatches};

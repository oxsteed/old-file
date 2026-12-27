'use strict';
const addressActivation=require('./w9AddressActivation');
const address=require('./w9AddressEncryption');
const ipActivation=require('./w9IpAuditActivation');
const ip=require('./w9IpAuditEncryption');

// One writer coordinator inside the original saveW9 transaction. Disabled
// stages must not prepare their keys or request extra source projections.
function prepare(){
  return {
    addressKeys:addressActivation.dualWrite?address.prepareKeys():null,
    ipKeys:ipActivation.dualWrite?ip.prepareKeys():null
  };
}
function insertSql(sql,{addressKeys,ipKeys}){
  if(!addressKeys&&!ipKeys)return sql;
  return sql+' RETURNING id::text AS id, user_id::text AS user_id'+
    (addressKeys?', address':'')+
    (ipKeys?', ip_address, extract(epoch FROM signed_at)::text AS signed_at, year_applicable, extract(epoch FROM created_at)::text AS created_at':'');
}
async function finish(client,inserted,userId,{addressKeys,ipKeys}){
  if(!addressKeys&&!ipKeys)return;
  if(inserted.rows.length!==1||inserted.rows[0].user_id!==userId)
    throw new Error(addressKeys?'W9 address encryption unavailable':'W9 IP audit encryption unavailable');
  if(addressKeys)await address.insertNewW9Address(client,inserted.rows[0],addressKeys);
  if(ipKeys)await ip.insertNewW9IpAudit(client,inserted.rows[0],ipKeys);
}
module.exports={prepare,insertSql,finish};

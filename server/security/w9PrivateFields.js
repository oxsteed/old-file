'use strict';
const addressActivation=require('./w9AddressActivation');
const address=require('./w9AddressEncryption');
const ipActivation=require('./w9IpAuditActivation');
const ip=require('./w9IpAuditEncryption');
const {filing,failure}=require('./privateRecords');

// One writer coordinator inside the original saveW9 transaction. Disabled
// stages must not prepare their keys or request extra source projections.
function prepare(){
  return {
    filingSession:filing.begin(),
    addressKeys:addressActivation.dualWrite?address.prepareKeys():null,
    ipKeys:ipActivation.dualWrite?ip.prepareKeys():null
  };
}
function insertSql(sql,{addressKeys,ipKeys,filingSession,tinIntegrity}){
  if(!addressKeys&&!ipKeys&&!filingSession&&!tinIntegrity)return sql;
  const columns = ['id::text AS id', 'user_id::text AS user_id'];
  if (addressKeys) columns.push('address');
  if (ipKeys) columns.push('ip_address', 'extract(epoch FROM signed_at)::text AS signed_at',
    'year_applicable', 'extract(epoch FROM created_at)::text AS created_at');
  if (filingSession) {
    columns.push('legal_name', 'business_name', 'tax_classification', 'ssn_last4',
      'extract(epoch FROM signed_at)::text AS signed_epoch');
    if (!ipKeys) columns.push('year_applicable');
  }
  return sql + ' RETURNING ' + columns.join(', ');
}
async function finish(client,inserted,userId,{addressKeys,ipKeys,filingSession}){
  if(!addressKeys&&!ipKeys&&!filingSession)return;
  if(inserted.rows.length!==1||inserted.rows[0].user_id!==userId){
    if(filingSession)throw failure();
    throw new Error(addressKeys?'W9 address encryption unavailable':'W9 IP audit encryption unavailable');
  }
  if(addressKeys)await address.insertNewW9Address(client,inserted.rows[0],addressKeys);
  if(ipKeys)await ip.insertNewW9IpAudit(client,inserted.rows[0],ipKeys);
  if(filingSession){
    const row=inserted.rows[0];
    await filingSession.insert(client,row,{userId});
    if(filing.strict){
      // There is no public filing-content endpoint. Re-read the persisted
      // filing for the authenticated owner before committing completion.
      const {rows}=await client.query(
        `SELECT s.id,s.user_id,s.year_applicable,extract(epoch FROM s.signed_at)::text AS signed_epoch,
                s.legal_name,s.business_name,s.tax_classification,s.ssn_last4, ${filing.projection}
           FROM public.w9_records s ${filing.join}
          WHERE s.id=$1 AND s.user_id=$2`,[row.id,userId]);
      if(rows.length!==1)throw failure();
      filingSession.read(rows[0],{userId});
    }
  }
}
module.exports={prepare,insertSql,finish};

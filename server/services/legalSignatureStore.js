'use strict';
const {randomUUID}=require('crypto');
const activation=require('../security/legalSignatureActivation');
const {FIELDS,SHADOWS,BINDINGS,encryptName,decryptName}=require('../security/legalSignatureFields');

// Same legacy SQL, params, and transaction boundaries while source OFF.
// Staged writer performs all ciphertext/plaintext changes in one statement;
// bound UUID is allocated before encryption, not after INSERT.
async function insertAcceptance(db,{userId,documentType,versionNumber,firstName,lastName,ipAddress,userAgent},
  {dualWrite=activation.dualWrite,env=process.env}={}){
  if(!dualWrite)return db.query(
    `INSERT INTO user_legal_acceptances
       (user_id, document_type, version_number, first_name, last_name, ip_address, user_agent, accepted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
     RETURNING id, accepted_at`,
    [userId,documentType,versionNumber,firstName,lastName,ipAddress,userAgent]
  );
  // The actual legacy schema still requires document_id. This staged writer
  // retains the existing type-only contract; no guessed UUID or taxonomy.
  const row={id:randomUUID(),user_id:userId,document_id:null,document_type:documentType,version_number:Number(versionNumber),
    signature_first_name:null,signature_last_name:null,first_name:firstName,last_name:lastName};
  const ciphertexts=FIELDS.map(field=>encryptName(row,field,row[field],env));
  return db.query(
    `INSERT INTO user_legal_acceptances
       (id,user_id,document_type,version_number,first_name,last_name,ip_address,user_agent,${SHADOWS.join(',')},accepted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CURRENT_TIMESTAMP)
     RETURNING id,accepted_at`,[row.id,userId,documentType,versionNumber,firstName,lastName,ipAddress,userAgent,...ciphertexts]
  );
}
async function restoreAcceptance(db,{id,userId,documentType,versionNumber,firstName,lastName,ipAddress,userAgent},
  {dualWrite=activation.dualWrite,env=process.env}={}){
  if(!dualWrite)return db.query(
    `UPDATE user_legal_acceptances
       SET deleted_at = NULL, first_name = $4, last_name = $5, ip_address = $6, user_agent = $7,
           accepted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND user_id = $2 AND document_type = $3
       RETURNING id, accepted_at`,
    [id,userId,documentType,firstName,lastName,ipAddress,userAgent]
  );
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const found=await client.query(`SELECT ${[...BINDINGS,...FIELDS,...SHADOWS].join(',')}
      FROM user_legal_acceptances WHERE id=$1 AND user_id=$2 AND document_type=$3 AND version_number=$4 FOR UPDATE`,
    [id,userId,documentType,versionNumber]);
    let result={rows:[]};
    if(found.rows.length){
      const row=found.rows[0];
      // No re-acceptance can silently overwrite present corrupt evidence.
      for(const field of FIELDS){
        const cipher=row[field+'_encrypted'];
        if(cipher!==null&&decryptName(row,field,cipher,env)!==row[field])
          throw new Error('Legal signature evidence mismatch');
      }
      const fresh={...row,first_name:firstName,last_name:lastName};
      const shadows=FIELDS.map(field=>encryptName(fresh,field,fresh[field],env));
      result=await client.query(`UPDATE user_legal_acceptances
        SET deleted_at=NULL,first_name=$5,last_name=$6,ip_address=$7,user_agent=$8,
          signature_first_name_encrypted=$9,signature_last_name_encrypted=$10,
          first_name_encrypted=$11,last_name_encrypted=$12,accepted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
        WHERE id=$1 AND user_id=$2 AND document_type=$3 AND version_number=$4 RETURNING id,accepted_at`,
      [id,userId,documentType,versionNumber,firstName,lastName,ipAddress,userAgent,...shadows]);
    }
    await client.query('COMMIT');return result;
  }catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
  finally{client.release();}
}
module.exports={insertAcceptance,restoreAcceptance};

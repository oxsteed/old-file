'use strict';
// Sole current license UPSERT; audited entrypoint guards mirror protection
// before opening its existing transaction. Direct test injection is local.
const {stageLicenseNumber}=require('../../security/featureLicenseFields');

async function upsertFeatureLicense(client,key,license,adminId,options){
    const shadow=stageLicenseNumber(key,license.number,options);
    await client.query(
      `INSERT INTO platform_feature_licenses
         (feature_key, license_type, license_number, region, expires_at, document_ref, notes, recorded_by${shadow?', license_number_encrypted':''})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8${shadow?', $9':''})
       ON CONFLICT (feature_key) DO UPDATE SET
         license_type = EXCLUDED.license_type, license_number = EXCLUDED.license_number${shadow?', license_number_encrypted = EXCLUDED.license_number_encrypted':''},
         region = EXCLUDED.region, expires_at = EXCLUDED.expires_at,
         document_ref = EXCLUDED.document_ref, notes = EXCLUDED.notes,
         recorded_by = EXCLUDED.recorded_by, recorded_at = NOW(), updated_at = NOW()`,
      [key, license.type, license.number, license.region, license.expiresAt, license.documentRef, license.notes, adminId,...(shadow?[shadow]:[])],
    );
}
module.exports={upsertFeatureLicense};

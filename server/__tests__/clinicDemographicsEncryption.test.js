'use strict';
// Synthetic rows, actual repository envelope cipher with the test-suite key.
// No real PHI, database, providers or production key.
const mockQuery=jest.fn(),mockTx=jest.fn();
jest.mock('../db',()=>({query:(...args)=>mockQuery(...args),
  connect:async()=>({query:(...args)=>mockTx(...args),release(){}})}));
const svc=require('../services/clinicService');
const enc=require('../utils/encryption');
const C='11111111-1111-4111-8111-111111111111',U='22222222-2222-4222-8222-222222222222',
 P='33333333-3333-4333-8333-333333333333',WRONG='44444444-4444-4444-8444-444444444444';
const aad=(profile,id=P)=>({purpose:profile?'identity':'contact',table:'clinic_patients',column:profile?'clinical_profile_encrypted':'identity_encrypted',rowId:id});
const payload=(profile,value,id=P)=>enc.encrypt(JSON.stringify(value),aad(profile,id));
const open=(profile,ct,id=P)=>JSON.parse(enc.decrypt(ct,aad(profile,id)));
let role,row;
const blank=()=>({id:P,clinic_id:C,patient_code:'P-00001',sex:'unknown',age_years:null,date_of_birth:null,blood_type:null,
  identity_encrypted:payload(false,{firstName:'Synthetic',lastName:'Chart'}),clinical_profile_encrypted:payload(true,{})});
beforeEach(()=>{
 role='clinician';row=blank();mockQuery.mockReset();mockTx.mockReset();
 mockQuery.mockImplementation(async()=>({rows:[{role}]}));
 mockTx.mockImplementation(async(sql,args)=>{
   if(sql==='BEGIN'||sql==='ROLLBACK'||sql==='COMMIT')return {rows:[]};
   if(sql.includes('SELECT id FROM clinics WHERE'))return {rows:[{id:C}]};
   if(sql.includes('FROM clinic_staff'))return {rows:[{role}]};
   if(sql.includes('UPDATE clinics'))return {rows:[{seq:1}]};
   if(sql.includes('gen_random_uuid'))return {rows:[{id:P}]};
   if(sql.includes('INSERT INTO clinic_access_log'))return {rows:[]};
   if(sql.includes('INSERT INTO clinic_patients')){
     row={...blank(),identity_encrypted:args[3],clinical_profile_encrypted:args[5],sex:args[6],date_of_birth:args[7],age_years:args[8],blood_type:args[9]};
     return {rows:[row]};
   }
   if(sql.includes('UPDATE clinic_patients')){
     row={...row,identity_encrypted:args[0],clinical_profile_encrypted:args[1],sex:args[3],date_of_birth:args[4],age_years:args[5],blood_type:args[6]};
     return {rows:[row]};
   }
   if(sql.includes('FROM clinic_patients'))return {rows:[row]};
   throw Error('Unexpected synthetic query '+sql);
 });
});
const input={firstName:'Synthetic',lastName:'Chart',sex:'female',dateOfBirth:'2000-01-01',ageYears:26,bloodType:'O+',allergies:'synthetic'};
test('registration uses row-bound contact and clinical envelopes; front desk does not decrypt clinical payload',async()=>{
 const result=await svc.registerPatient(C,U,input);
 expect(result).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:26,bloodType:'O+'});
 expect(row).toMatchObject({sex:'unknown',date_of_birth:null,age_years:null,blood_type:null});
 expect(open(false,row.identity_encrypted)).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:26});
 expect(open(true,row.clinical_profile_encrypted)).toMatchObject({bloodType:'O+',allergies:'synthetic'});
 expect(()=>open(false,row.identity_encrypted,WRONG)).toThrow();
 expect(()=>open(true,row.clinical_profile_encrypted,WRONG)).toThrow();
 role='receptionist';
 // Deliberately transplant clinical ciphertext. Front-desk reading must
 // not even attempt to decrypt the clinical envelope (row binding fails).
 row.clinical_profile_encrypted=payload(true,{bloodType:'O+'},WRONG);
 const metadata=await svc.getPatient(C,U,P);
 expect(metadata).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:26});
 expect(metadata).not.toHaveProperty('bloodType');
 expect(metadata).not.toHaveProperty('allergies');
 const projection=mockTx.mock.calls.filter(([sql])=>sql.includes('FROM clinic_patients')).at(-1)[0];
 expect(projection).not.toMatch(/SELECT\s+\*|clinical_profile_encrypted|blood_type/);
 const preserved=row.clinical_profile_encrypted;
 const corrected=await svc.updatePatient(C,U,P,{ageYears:27});
 expect(corrected.ageYears).toBe(27);expect(corrected).not.toHaveProperty('bloodType');
 expect(row.clinical_profile_encrypted).toBe(preserved);
 role='clinician';
 await expect(svc.getPatient(C,U,P)).rejects.toMatchObject({status:503});
});
test('clinical-only update preserves demographics; lookup roles never disclose DOB, sex or blood type',async()=>{
 await svc.registerPatient(C,U,input);
 const updated=await svc.updatePatient(C,U,P,{bloodType:'A+'});
 expect(updated).toMatchObject({dateOfBirth:'2000-01-01',ageYears:26,sex:'female',bloodType:'A+'});
 role='cashier';
 const match=await svc.findPatientByCode(C,U,'P-00001');
 for(const key of ['dateOfBirth','ageYears','sex','bloodType'])expect(match).not.toHaveProperty(key);
 role='receptionist';
 const roster=await svc.listPatients(C,U);
 expect(roster[0].ageYears).toBe(26);
 for(const key of ['dateOfBirth','sex','bloodType'])expect(roster[0]).not.toHaveProperty(key);
 await expect(svc.updatePatient(C,U,P,{bloodType:'B+'})).rejects.toMatchObject({status:403});
});
test('legacy authorized reads compatible but legacy edits and mixed/truncated/ciphertext substitution fail closed',async()=>{
 row={...blank(),sex:'female',date_of_birth:'2000-01-01',age_years:26,blood_type:'O+'};
 expect(await svc.getPatient(C,U,P)).toMatchObject({sex:'female',dateOfBirth:'2000-01-01',ageYears:26,bloodType:'O+'});
 await expect(svc.updatePatient(C,U,P,{ageYears:27})).rejects.toMatchObject({status:409});
 expect(mockTx.mock.calls.some(([sql])=>sql.includes('UPDATE clinic_patients'))).toBe(false);
 row.identity_encrypted=payload(false,{firstName:'Synthetic',lastName:'Chart',sex:'female',dateOfBirth:'2000-01-01',ageYears:26});
 await expect(svc.getPatient(C,U,P)).rejects.toMatchObject({status:503});
 row=blank();row.identity_encrypted=payload(false,{firstName:'Synthetic',lastName:'Chart',sex:'female'});
 await expect(svc.getPatient(C,U,P)).rejects.toMatchObject({status:503});
 row.identity_encrypted=payload(false,{firstName:'Synthetic',lastName:'Chart',sex:'female',dateOfBirth:'2000-01-01',ageYears:26},WRONG);
 await expect(svc.getPatient(C,U,P)).rejects.toMatchObject({status:503});
 row=blank();row.clinical_profile_encrypted=payload(true,{bloodType:'X'});
 await expect(svc.getPatient(C,U,P)).rejects.toMatchObject({status:503});
});
test('registry marks empty sentinel never stored and migration refuses history without destructive DML',()=>{
 const registry=require('../security/dataClassificationRegistry.json').tables['public.clinic_patients'];
 for(const field of ['sex','date_of_birth','age_years','blood_type'])expect(registry[field][1]).toBe('never-stored');
 const sql=require('node:fs').readFileSync(require('node:path').join(__dirname,'../migrations/20261229124800_clinic_demographics_encryption_guard.sql'),'utf8');
 expect(sql).toMatch(/RAISE EXCEPTION/);expect(sql).toMatch(/sex IS DISTINCT FROM 'unknown'/);
 for(const field of ['date_of_birth','age_years','blood_type'])expect(sql).toContain(field+' IS NOT NULL');
 expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|DROP)\s+(?:TABLE|FROM|public\.)|\bNOT VALID\b/i);
});

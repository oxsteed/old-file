'use strict';
// Actual encryption with isolated synthetic transaction doubles; no database,
// production key or provider. Protected migrated DB suite proves SQL guard.
const fs=require('node:fs'),path=require('node:path');
const mockQuery=jest.fn(),mockTx=jest.fn();
jest.mock('../db',()=>({query:(...args)=>mockQuery(...args),
  connect:async()=>({query:(...args)=>mockTx(...args),release(){}})}));
const svc=require('../services/clinicService');
const enc=require('../utils/encryption');
const C='11111111-1111-4111-8111-111111111111',U='22222222-2222-4222-8222-222222222222',
 P='33333333-3333-4333-8333-333333333333',V='44444444-4444-4444-8444-444444444444',
 WRONG='55555555-5555-4555-8555-555555555555';
const aad=rowId=>({purpose:'identity',table:'clinic_visits',column:'encounter_encrypted',rowId});
const encrypted=(value,rowId=V)=>enc.encrypt(JSON.stringify(value),aad(rowId));
let role,row;
const base=()=>({id:V,clinic_id:C,patient_id:P,status:'in_consultation',vitals:{},encounter_encrypted:null});
const queryWrites=()=>mockTx.mock.calls.filter(([sql])=>/^(?:\s*)(?:INSERT INTO|UPDATE) clinic_visits/.test(sql));
beforeEach(()=>{
 role='clinician';row=base();mockQuery.mockReset();mockTx.mockReset();
 mockQuery.mockImplementation(async()=>({rows:[{role}]}));
 mockTx.mockImplementation(async(sql,params)=>{
   if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
   if(sql.includes('SELECT id FROM clinics WHERE'))return {rows:[{id:C}]};
   if(sql.includes('FROM clinic_staff'))return {rows:[{role}]};
   if(sql.includes('FROM clinic_patients'))return {rows:[{id:P,patient_code:'P-FIXTURE'}]};
   if(sql.includes('AS local_date'))return {rows:[{local_date:'2030-01-01'}]};
   if(sql.includes('INSERT INTO clinic_daily_counters'))return {rows:[{last_token:2}]};
   if(sql.includes('gen_random_uuid'))return {rows:[{id:V}]};
   if(sql.includes('INSERT INTO clinic_access_log'))return {rows:[]};
   if(sql.includes('SELECT id, queue_token FROM clinic_visits'))return {rows:[]};
   if(sql.includes('INSERT INTO clinic_visits')) {
     row={...base(),status:'waiting',encounter_encrypted:params[6],vitals:JSON.parse(params[7])};
     return {rows:[row]};
   }
   if(sql.includes('UPDATE clinic_visits')){
     if(sql.includes('encounter_encrypted = $1'))row={...row,encounter_encrypted:params[0],vitals:JSON.parse(params[1])};
     else row={...row,status:params[0]};
     return {rows:[row]};
   }
   if(sql.includes('FROM clinic_visits'))return {rows:[row]};
   throw Error('Unexpected synthetic transaction SQL: '+sql);
 });
});
test('new check-in and partial encounter edits write only encrypted vitals with exact row binding',async()=>{
 const first=await svc.checkInVisit(C,U,{patientId:P,chiefComplaint:'Synthetic complaint',vitals:{temperatureC:37.6}});
 expect(first.vitals).toEqual({temperatureC:37.6});
 expect(queryWrites()[0][1][7]).toBe('{}');
 expect(JSON.parse(enc.decrypt(row.encounter_encrypted,aad(V)))).toEqual({chiefComplaint:'Synthetic complaint',vitals:{temperatureC:37.6}});
 expect(()=>enc.decrypt(row.encounter_encrypted,aad(WRONG))).toThrow();
 row.status='in_consultation';
 const result=await svc.recordEncounter(C,U,V,{diagnosis:'Synthetic diagnosis',vitals:{pulseBpm:85}});
 expect(result.vitals).toEqual({temperatureC:37.6,pulseBpm:85});
 expect(queryWrites()[1][1][1]).toBe('{}');
 const payload=JSON.parse(enc.decrypt(row.encounter_encrypted,aad(V)));
 expect(payload).toEqual({chiefComplaint:'Synthetic complaint',diagnosis:'Synthetic diagnosis',vitals:{temperatureC:37.6,pulseBpm:85}});
 const read=await svc.listPatientVisits(C,U,P);
 expect(read[0].vitals).toEqual(payload.vitals);
 role='receptionist';
 const metadata=await svc.listPatientVisits(C,U,P);
 expect(metadata[0]).not.toHaveProperty('vitals');
 expect(metadata[0]).not.toHaveProperty('diagnosis');
 const projected=mockTx.mock.calls.filter(([sql])=>sql.includes('FROM clinic_visits')).at(-1)[0];
 expect(projected).not.toMatch(/SELECT\s+\*|encounter_encrypted|\bvitals\b/);
});
test('vital-only encounter can complete, empty clinical encounter cannot',async()=>{
 row.encounter_encrypted=encrypted({vitals:{pulseBpm:85}});
 expect((await svc.transitionVisit(C,U,V,'completed')).status).toBe('completed');
 row={...base(),encounter_encrypted:encrypted({vitals:{}})};
 await expect(svc.transitionVisit(C,U,V,'completed')).rejects.toMatchObject({status:400});
});
test('legacy read compatibility is read-only; conflicting or invalid vital evidence fails closed',async()=>{
 row={...base(),vitals:{pulseBpm:85},encounter_encrypted:encrypted({chiefComplaint:'Legacy fixture'})};
 expect((await svc.listPatientVisits(C,U,P))[0].vitals).toEqual({pulseBpm:85});
 await expect(svc.recordEncounter(C,U,V,{diagnosis:'Not migrated'})).rejects.toMatchObject({status:409});
 expect(queryWrites()).toHaveLength(0);
 row.encounter_encrypted=encrypted({vitals:{pulseBpm:85}});
 await expect(svc.listPatientVisits(C,U,P)).rejects.toMatchObject({status:503});
 row={...base(),encounter_encrypted:encrypted({vitals:{pulseBpm:'85'}})};
 await expect(svc.listPatientVisits(C,U,P)).rejects.toMatchObject({status:503});
 row.encounter_encrypted=encrypted({vitals:{pulseBpm:85}},WRONG);
 await expect(svc.listPatientVisits(C,U,P)).rejects.toMatchObject({status:503});
});
test('source guard is additive, validates every row and never erases historical vitals',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../migrations/20261229124600_clinic_vitals_encryption_guard.sql'),'utf8');
 expect(sql).toMatch(/vitals IS DISTINCT FROM '\{\}'::jsonb/);
 expect(sql).toMatch(/RAISE EXCEPTION/);
 expect(sql).toMatch(/ADD CONSTRAINT clinic_visits_vitals_empty_only CHECK \(vitals = '\{\}'::jsonb\)/);
 expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|DROP)\s+(?:TABLE|FROM|public\.)|\bNOT VALID\b/i);
 const registry=require('../security/dataClassificationRegistry.json');
 expect(registry.tables['public.clinic_visits'].vitals.slice(0,2)).toEqual(['S2','never-stored']);
 expect(registry.tables['public.clinic_visits'].encounter_encrypted.slice(0,2)).toEqual(['S2','encrypted']);
});

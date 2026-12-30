'use strict';
const service=require('../services/localEconomyService');
const user={id:'00000000-0000-4000-8000-000000000010'};
const offering='00000000-0000-4000-8000-000000000020';
const facility='00000000-0000-4000-8000-000000000030';
const key='offline:v2:00000000-0000-4000-8000-000000000040';
const id='00000000-0000-4000-8000-000000000050';
function fixture(kind, row, charge=null, other=false){
 const query=jest.fn(async(sql)=>{
   if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK'||sql.includes('advisory_xact_lock'))return {rows:[]};
   if(sql.startsWith('SELECT id FROM'))return {rows:other?[{id}]:[]};
   if(sql.startsWith('SELECT * FROM le_'+kind))return {rows:[row]};
   if(sql.includes('SELECT savings_plan_id'))return {rows:charge?[charge]:[]};
   throw Error('Unexpected mutation '+sql);
 });
 return {query,db:{connect:async()=>({query,release:()=>{}})}};
}
test('same appointment replay defaults quantity and null reason, with no repeat charge or reservation',async()=>{
 const row={id,offering_id:offering,slot_id:null,quantity:'1',consent_id:null,reason_ciphertext:null};
 const {db,query}=fixture('appointments',row);
 await expect(service.bookAppointment(user,{offeringId:offering,idempotencyKey:key},db)).resolves.toEqual({appointment:row,replayed:true});
 expect(query.mock.calls[1][0]).toMatch(/pg_advisory_xact_lock/);
 expect(query.mock.calls.at(-1)[0]).toBe('COMMIT');
});
test('changed amount, reason, savings choice and cross-kind operation reject safely',async()=>{
 const row={id,offering_id:offering,slot_id:null,quantity:1,consent_id:null,reason_ciphertext:null};
 for(const changed of [{quantity:2},{reason:'Different synthetic reason'},{savingsPlanId:facility}]){
   const {db,query}=fixture('appointments',row);
   await expect(service.bookAppointment(user,{offeringId:offering,idempotencyKey:key,...changed},db)).rejects.toMatchObject({code:'idempotency_conflict'});
   expect(query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
 }
 const {db}=fixture('appointments',row,null,true);
 await expect(service.bookAppointment(user,{offeringId:offering,idempotencyKey:key},db)).rejects.toMatchObject({code:'idempotency_conflict'});
});
test('ticket replay uses same request, rejects changed kind or priority',async()=>{
 const row={id,facility_id:facility,offering_id:offering,meter_account_id:null,kind:'other',priority:'normal',detail_ciphertext:null};
 const {db}=fixture('tickets',row);
 await expect(service.createTicket(user,{facilityId:facility,offeringId:offering,idempotencyKey:key},db)).resolves.toEqual({ticket:row,replayed:true});
 const bad=fixture('tickets',row);
 await expect(service.createTicket(user,{facilityId:facility,offeringId:offering,idempotencyKey:key,priority:'urgent'},bad.db)).rejects.toMatchObject({code:'idempotency_conflict'});
});

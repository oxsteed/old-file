'use strict';
const {tables,header,debtBaseline}=require('../security/dataClassificationRegistry.json');
const entry=(table,column)=>tables['public.'+table]?.[column];
test('Hub invoice and deposit evidence is hashed, never raw content or new plaintext debt',()=>{
 for(const [t,c] of [['hub_meter_invoices','digest'],['hub_meter_policies','digest'],['hub_rental_deposits','evidence_sha256'],['hub_rental_deposits','reviewed_evidence_sha256']]){
  expect(entry(t,c)?.slice(0,2)).toEqual(['S1','hashed']);
  expect(debtBaseline).not.toContain(`public.${t}.${c}`);
 }
 expect(header.summary.byProtection['plaintext-debt']).toBe(5600);
 expect(debtBaseline).toHaveLength(5600);
});
test('auditable states, scoped actor references and quarantine positions carry no raw personal content',()=>{
 for(const [t,c] of [['hub_meter_policies','accepted_by'],['hub_meter_policies','tax_treatment'],['hub_meter_invoice_disputes','reason_code'],['hub_rental_deposit_policies','approved_by'],['hub_rental_deposits','reviewed_by'],['hub_rental_deposits','settled_by'],['hub_quality_disposition_decisions','decision'],['hub_quality_disposition_executions','position_event'],['hub_quality_disposition_recheck_lines','check_code']]){
  expect(entry(t,c)?.slice(0,2)).toEqual(['O1','plaintext-justified']);
 }
 for(const [t,cols] of Object.entries(tables))if(/^public\.hub_(?:meter_|rental_deposit|quality_disposition)/.test(t)){
  expect(Object.keys(cols).filter(c=>/^(?:note|description|evidence|attachment|email|phone|address|plain_text|password|pin|secret|token)$/.test(c))).toEqual([]);
  expect(Object.values(cols).every(c=>c[1]!=='plaintext-debt')).toBe(true);
 }
});

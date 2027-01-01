'use strict';
const {summarizeLinkedMaterials}=require('../services/hubMaterialProcurementService');
const source={rail:'hub_order',source_id:'one',quantity:'3',material_minor:'301',verified:true,line_id:'receipt-one',
 receipt_count:'1',receipt_units:'3',issued_units:'1',net_units:'2',other_disposition:false,issue_evidence_missing:false};
test('verified linked raw material source uses exact cumulative integer allocation, not COGS twice',()=>{
 expect(summarizeLinkedMaterials([source])).toMatchObject({basis:'verified_linked_sources_only',sourceCount:1,
  acquisitionMinor:'301',awaitingReceiptMinor:'0',issuedMinor:'100',remainingRawMinor:'201',reconciliationRequired:false});
 expect(summarizeLinkedMaterials([{...source,issued_units:'3',net_units:'0'}])).toMatchObject({acquisitionMinor:'301',issuedMinor:'301',remainingRawMinor:'0'});
});
test('paid, unattested/received allocation still pending: exact acquisition is disclosed separately, no stock or issued cost',()=>{
 expect(summarizeLinkedMaterials([source,{rail:'supplier_invoice',source_id:'two',quantity:'3',material_minor:'392',verified:true,line_id:null}])).toMatchObject({
  sourceCount:2,acquisitionMinor:'693',awaitingReceiptMinor:'392',issuedMinor:'100',remainingRawMinor:'201',reconciliationRequired:false});
});
test('no linked paid sources is zero only within that explicitly limited scope',()=>{
 expect(summarizeLinkedMaterials([])).toEqual({basis:'verified_linked_sources_only',sourceCount:0,acquisitionMinor:'0',awaitingReceiptMinor:'0',issuedMinor:'0',remainingRawMinor:'0',reconciliationRequired:false,blockers:[]});
});
test.each([{verified:false},{material_minor:null},{net_units:'3'},{issued_units:'4'},{other_disposition:true},{issue_evidence_missing:true},{receipt_count:'2'},{receipt_units:'2'},{quantity:'0'},{receipt_count:null}])('unverified or unexplained raw material evidence cannot produce partial totals: %j',change=>{
 const result=summarizeLinkedMaterials([{...source,...change},{...source,source_id:'other',line_id:'other-line'}]);
 expect(result).toMatchObject({acquisitionMinor:null,awaitingReceiptMinor:null,issuedMinor:null,remainingRawMinor:null,reconciliationRequired:true});
});
test('same warehouse line or same canonical source cannot count twice across source rails',()=>{
 for(const rows of [[source,source],[source,{...source,rail:'supplier_invoice',source_id:'two'}]])expect(summarizeLinkedMaterials(rows)).toMatchObject({
  reconciliationRequired:true,acquisitionMinor:null,blockers:expect.arrayContaining(['material_source_duplicate'])});
});

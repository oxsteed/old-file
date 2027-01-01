'use strict';
const {marketplacePreview,procurementPreview}=require('../services/hubPricingAccountingPreview');
const sale={merchandiseMinor:'10001',buyerTaxMinor:'1000',shippingMinor:'500',depositMinor:'5000',rateBps:300,salePeriod:'2027-01',refunds:[]};
const refund=(referenceId,period,merchandiseMinor,buyerTaxMinor='0',shippingMinor='0',depositMinor='0')=>({referenceId,period,merchandiseMinor,buyerTaxMinor,shippingMinor,depositMinor});
test.each([[300,'300'],[500,'500'],[0,'0']])('proposed fee uses only merchandise at %i basis points',(rateBps,proposedFeeMinor)=>{
 expect(marketplacePreview({...sale,rateBps})).toMatchObject({proposedFeeMinor,actualFeeMinor:'0',activationAllowed:false,feeTaxAllocation:null,mode:'simulation_only'});
});
test('partial and full eligible refund reverse exact cumulative original fee across periods',()=>{
 const v=marketplacePreview({...sale,refunds:[refund('refund1','2027-01','3333'),refund('refund2','2027-02','3333'),refund('refund3','2027-02','3335','1000','500','5000')]});
 expect(v.refunds.map(r=>r.feeReversalMinor)).toEqual(['99','100','101']);
 expect(v).toMatchObject({proposedFeeReversalMinor:'300',proposedNetFeeMinor:'0',remainingMerchandiseMinor:'0'});
 expect(v.periods).toMatchObject([{period:'2027-01',feeDebitMinor:'300',feeCreditMinor:'99',signedFeeMinor:'201',merchandiseNetAfterFeeMinor:'6467'},
  {period:'2027-02',feeDebitMinor:'0',feeCreditMinor:'201',signedFeeMinor:'-201',merchandiseNetAfterFeeMinor:'-6467',depositReturnedMinor:'5000'}]);
});
test('a fee credit in a later period does not rewrite the original period',()=>{
 const original=marketplacePreview(sale);
 const next=marketplacePreview({...sale,refunds:[refund('r','2027-03','10001')]});
 expect(next.periods[0]).toEqual(original.periods[0]);
 expect(next.periods[1]).toMatchObject({feeDebitMinor:'0',feeCreditMinor:'300',signedFeeMinor:'-300'});
});
test('non-merchandise refund leaves original fee unchanged and deposit is not income',()=>{
 const v=marketplacePreview({...sale,refunds:[refund('r','2027-02','0','1000','500','5000')]});
 expect(v).toMatchObject({proposedFeeReversalMinor:'0',proposedNetFeeMinor:'300'});
 expect(v.periods[1]).toMatchObject({merchandiseNetAfterFeeMinor:'0',depositReturnedMinor:'5000'});
});
test.each([
 [refund('r','2027-02','10002')],[refund('r','2027-02','0','1001')],
 [refund('r','2027-02','0','0','501')],[refund('r','2027-02','0','0','0','5001')],
 [refund('r','2027-02','0')],[refund('r','2026-12','1')],
 [refund('r','2027-02','1'),refund('r','2027-02','2')],
 [refund('r','2027-02','1'),refund('s','2027-01','1')],
 [refund('r','2027-02','9999'),refund('s','2027-02','3')],
 [refund('r','2027-02','1.5')],[refund('r','2027-02','-1')]
])('rejects allocations exceeding original, ambiguous replay, invalid or out-of-order events',(...rows)=>{
 expect(()=>marketplacePreview({...sale,refunds:rows})).toThrow('Invalid pricing simulation input');
});
test('no rounding remainder even on many small merchandise-only refunds',()=>{
 const v=marketplacePreview({...sale,merchandiseMinor:'101',rateBps:500,refunds:[...Array(100)].map((_,i)=>refund(String(i),'2027-02',i===99?'2':'1'))});
 expect(v.proposedFeeMinor).toBe('5');expect(v.proposedFeeReversalMinor).toBe('5');expect(v.proposedNetFeeMinor).toBe('0');
});
const supplier={supplierMinor:'300',supplierCurrency:'USD',fxSourcePrincipalMinor:'39000',fxFeeMinor:'392',verifiedTargetMinor:'300',serviceRateBps:200};
test('exact supplier denomination and FX component separated from optional service fee',()=>{
 expect(procurementPreview(supplier)).toMatchObject({supplierMinor:'300',supplierCurrency:'USD',sourceCostMinor:'39392',
  sourcePrincipalMinor:'39000',fxFeeMinor:'392',proposedServiceFeeMinor:'780',hypotheticalTotalHtgMinor:'40172',
  actualFeeMinor:'0',sourceEvidenceVerified:false,activationAllowed:false,feeTaxAllocation:null});
});
test('zero procurement service fee leaves supplier and FX cost unchanged',()=>{
 expect(procurementPreview({...supplier,serviceRateBps:0})).toMatchObject({sourceCostMinor:'39392',proposedServiceFeeMinor:'0',hypotheticalTotalHtgMinor:'39392'});
});
test.each([{verifiedTargetMinor:'301'},{serviceRateBps:201},{fxFeeMinor:null},{supplierCurrency:'EUR'},{supplierCurrency:'HTG'},{fxSourcePrincipalMinor:'2147483647'}])('rejects unsupported or mismatched supplier scenario %j',change=>{
 expect(()=>procurementPreview({...supplier,...change})).toThrow('Invalid pricing simulation input');
});
test('HTG scenario cannot invent FX expense or conversion principal',()=>{
 expect(procurementPreview({...supplier,supplierCurrency:'HTG',fxSourcePrincipalMinor:'300',fxFeeMinor:'0'})).toMatchObject({sourceCostMinor:'300',proposedServiceFeeMinor:'6',hypotheticalTotalHtgMinor:'306'});
});

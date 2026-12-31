'use strict';
const {allocateVerifiedCost,allocateVerifiedDispositionLoss,verifiedSafeguardExpenses}=require('../services/hubFinanceService');
const verified={materialMinor:'2000',laborMinor:'1000',producedUnits:'100',collectedUnits:'10',onHandUnits:'90',inTransitUnits:'0',released:true,hasReturn:false};
test('verified 100 produced, 10 collected, 90 remain: exact cost split',()=>{
 expect(allocateVerifiedCost(verified)).toEqual({total:3000n,recognized:300n,remaining:2700n});
});
test('integer allocation preserves total even on indivisible centimes',()=>{
 expect(allocateVerifiedCost({...verified,materialMinor:'2001',laborMinor:'1000',collectedUnits:'99',onHandUnits:'1'})).toEqual({total:3001n,recognized:2970n,remaining:31n});
 expect(allocateVerifiedCost({...verified,materialMinor:'2001',laborMinor:'1000',collectedUnits:'100',onHandUnits:'0'})).toEqual({total:3001n,recognized:3001n,remaining:0n});
});
test.each([{materialMinor:null},{laborMinor:null},{onHandUnits:'89'},{hasReturn:true},{released:false},{inTransitUnits:'1'},{laborMinor:'-1'}])('unknown or inconsistent inventory/cost never fabricates margin: %j',change=>{
 expect(allocateVerifiedCost({...verified,...change})).toBeNull();
});

const disposed={...verified,collectedUnits:'0',onHandUnits:'0',released:false,disposedUnits:'100',dispositionVerified:true};
test('independently executed full disposal recognizes cost as loss and never saleable stock',()=>{
 expect(allocateVerifiedDispositionLoss(disposed)).toEqual({total:3000n,recognized:0n,remaining:0n,loss:3000n});
});
test.each([{dispositionVerified:false},{disposedUnits:'90'},{onHandUnits:'5'},{collectedUnits:'1'},{released:true},{materialMinor:null},{laborMinor:null},{hasReturn:true}])('unproven disposal keeps loss unknown: %j',change=>{
 expect(allocateVerifiedDispositionLoss({...disposed,...change})).toBeNull();
});

const meter={netMinor:'700',unpaidMinor:'300',unbilledMinor:'0',reconciliationRequiredCount:0};
const deposit={reservedMinor:'8000',deductedMinor:'125',reconciliationRequired:false};
test('metered net and accrued amount plus posted deduction count once; reserve is not an expense',()=>{
 expect(verifiedSafeguardExpenses({meter,deposit})).toMatchObject({expense:1125n,meterPaid:700n,meterUnpaid:300n,depositReserved:8000n,depositDeducted:125n});
});
test.each([{netMinor:null},{unpaidMinor:null},{unbilledMinor:'10'},{reconciliationRequiredCount:1},{unbilledMinor:'0.1'}])('missing or unbilled meter evidence blocks exact margin: %j',change=>{
 expect(verifiedSafeguardExpenses({meter:{...meter,...change},deposit}).expense).toBeNull();
});
test.each([{reservedMinor:null},{deductedMinor:null},{reconciliationRequired:true},{deductedMinor:'-1'}])('unsettled/invalid deposit evidence never creates an expense: %j',change=>{
 expect(verifiedSafeguardExpenses({meter,deposit:{...deposit,...change}}).expense).toBeNull();
});

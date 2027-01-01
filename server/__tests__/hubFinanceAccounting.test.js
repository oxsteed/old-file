'use strict';
const {allocateVerifiedCost,allocateVerifiedDispositionLoss,verifiedSafeguardExpenses,verifiedReworkLineage}=require('../services/hubFinanceService');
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

const source={plan_id:'first',inventory_state:'unreleased',produced_units:'100',sold_units:'0',in_transit_units:'0',on_hand_units:'0',has_return:false,labor_minor:'1000'};
const successor={plan_id:'second',inventory_state:'released',produced_units:'100',sold_units:'10',in_transit_units:'0',on_hand_units:'90',has_return:false,labor_minor:'200'};
const edge={source_plan_id:'first',successor_plan_id:'second',quantity:'100',verified:true};
const rawCosts=new Map([['first','2000']]);
test('rework successor carries exactly 2000 material and original plus incremental labor, without new supply',()=>{
 const l=verifiedReworkLineage([source,successor],[edge],rawCosts);expect(l.valid).toBe(true);expect(l.outgoing.get('first')).toBe('second');expect(l.incoming.get('second')).toBe('first');
 expect(l.resolved.get('second')).toEqual({material:2000n,labor:1200n});
 expect(allocateVerifiedCost({materialMinor:'2000',laborMinor:'1200',producedUnits:'100',collectedUnits:'10',onHandUnits:'90',inTransitUnits:'0',released:true,hasReturn:false})).toEqual({total:3200n,recognized:320n,remaining:2880n});
});
test('missing increment or ancestor cost never fabricates rework margin',()=>{
 const missing=verifiedReworkLineage([source,{...successor,labor_minor:null}],[edge],rawCosts);expect(missing.valid).toBe(true);expect(missing.resolved.get('second')).toEqual({material:2000n,labor:null});
 expect(verifiedReworkLineage([source,successor],[edge],new Map()).resolved.get('second').material).toBeNull();
});
test.each([{...edge,verified:false},{...edge,quantity:'99'},{...edge,source_plan_id:'alien'},{...edge,source_plan_id:'second'},{...edge,successor_plan_id:'first'}])('rework proof or ownership mismatch rejects lineage %j',bad=>{expect(verifiedReworkLineage([source,successor],[bad],rawCosts).valid).toBe(false)});
test('rework cannot fork or disappear stock, including a forged cycle',()=>{
 expect(verifiedReworkLineage([source,successor],[edge,{...edge,source_plan_id:'second',successor_plan_id:'first'}],rawCosts).valid).toBe(false);
 expect(verifiedReworkLineage([source,successor,{...successor,plan_id:'third'}],[edge,{...edge,successor_plan_id:'third'}],rawCosts).valid).toBe(false);
 expect(verifiedReworkLineage([{...source,on_hand_units:'1'},successor],[edge],rawCosts).valid).toBe(false);
});

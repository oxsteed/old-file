'use strict';
const {allocateVerifiedCost}=require('../services/hubFinanceService');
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

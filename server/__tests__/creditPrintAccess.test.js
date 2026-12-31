'use strict';

jest.mock('../services/access/featureCatalog',()=>({
  FEATURES:[{key:'creditWallet',apiPrefixes:['/api/oxsteed-credit']}]
}));
jest.mock('../services/access/sectorCatalog',()=>({SECTORS:[],sectorKeyForFeature:()=> 'money'}));
jest.mock('../utils/logger',()=>({}));
jest.mock('../services/creditPrint/rules',()=>({
  enabled:()=>true,
  padFor:async(_db,token)=>{
    if(token!=='fixture') throw Error('Refuse');
    return {id:'paired-counter',cashierId:'cashier'};
  }
}));
jest.mock('../services/access/featureRegistry',()=>({
  resolveAccess:async(key,user)=>({key,allowed:user?.id==='cashier',reason:'invite_only'})
}));
const gate=require('../middleware/featureAccessGate').featureAccessGate();

async function call(path,headers={},method='POST') {
  const req={path,method,headers,get:name=>name==='X-Oxsteed-Print-Pad'?headers.pad:undefined};
  const result={status(n){this.code=n;return this;},json(){return this.code;}};
  const status=await gate(req,result,()=>200);
  expect(req.user).toBe(undefined);
  expect(req.verifiedCreditPadId).toBe(status===200?'paired-counter':undefined);
  return status;
}
test('only paired, sessionless pad requests use the assigned cashier for the wallet gate',async()=>{
  const prefix='/api/oxsteed-credit/printed/';
  for(const op of ['review','approve','reserve','capture','readiness']) {
    const path=prefix+'pad/'+op;
    expect(await call(path,{pad:'fixture'})).toBe(200);
    expect(await call(path,{pad:'unknown'})).toBe(403);
    expect(await call(path,{pad:'fixture',cookie:'session'})).toBe(403);
    expect(await call(path,{pad:'fixture',authorization:'Bearer fixture'})).toBe(403);
    expect(await call(path,{pad:'fixture'},'GET')).toBe(403);
  }
  for(const path of ['pad/review/other','scan','manage','approve','refund','request']) {
    expect(await call(prefix+path,{pad:'fixture'})).toBe(403);
  }
});

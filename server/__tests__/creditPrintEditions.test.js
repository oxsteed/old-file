'use strict';

jest.mock('../services/access/featureRegistry',()=>({resolveAccess:async()=>({allowed:true})}));
jest.mock('../utils/encryption',()=>({
  encrypt:(value,ctx)=>ctx.rowId+value,decrypt:(value,ctx)=>value.slice(ctx.rowId.length)
}));
jest.mock('../services/verifyCrypto',()=>({signCredential:payload=>JSON.stringify(payload)}));
jest.mock('../services/oxsteedCreditCardService',()=>({hashCardPinScrypt:async()=> 'protected'}));
jest.mock('../services/oxsteedCreditService',()=>({assertCreditRailEnabled:async()=>{}}));

const editions=require('../services/creditPrint/editions');
const uid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const id=uid(1),holder=uid(2),station=uid(3);
function fixture(stationPrint=true) {
  const row={id,card_id:uid(4),identity_id:uid(5),station_id:uid(6),station_print:stationPrint,
    version:1,state:'review',expires_at:new Date(Date.now()+600000),
    profile_cipher:id+JSON.stringify({name:'Example',photo:'test-photo'})};
  const card={id:row.card_id,customer_id:holder,identity_id:row.identity_id,credential_last4:'1234',
    holder_role:'customer',wallet_currency:'HTG'};
  return {row,events:[],async query(sql,p) {
    if(sql.startsWith('SELECT c.id,c.customer_id') || sql.startsWith('SELECT c.*')) return {rows:[card]};
    if(sql.includes('SELECT owner_user_id')) return {rows:[{owner_user_id:station}]};
    if(sql.startsWith('SELECT * FROM credit_print_editions')) return {rows:row.state==='retired'?[]:[{...row}]};
    if(sql.startsWith('SELECT e.*,c.customer_id')) return {rows:[{...row,customer_id:holder}]};
    if(sql.startsWith('INSERT INTO credit_print_events')) this.events.push(p[4]);
    else if(sql.includes("SET state='ready'")) row.state='ready';
    else if(sql.includes('SET printed_at=')) Object.assign(row,{printed_at:new Date(),profile_cipher:p[1],version:p[2]});
    else if(sql.includes("SET state='active'")) Object.assign(row,{state:'active',profile_cipher:p[1],pin_hash:p[2]});
    else if(sql.includes("SET state='retired'")) Object.assign(row,{state:'retired',profile_cipher:null,pin_hash:null});
    else throw Error(sql);
    return {rows:[]};
  }};
}
async function refused(action,code) {
  try {await action();} catch(error) {expect(error.code).toBe('credit_print_'+code);return;}
  throw Error('Expected '+code);
}

test('consent and an independent in-person decision are required before printing',async()=>{
  const db=fixture();
  await refused(()=>editions.request(db,holder,{consent:false}),'consent');
  await refused(()=>editions.manage(db,holder,{id,action:'approve',inPerson:true}),'stage');
  await refused(()=>editions.manage(db,uid(7),{id,action:'review'}),'station');
  await refused(()=>editions.manage(db,station,{id,action:'print'}),'stage');
  await refused(()=>editions.manage(db,station,{id,action:'approve'}),'in_person');
  const review=await editions.manage(db,station,{id,action:'review'});
  expect(review.photo).toBe('test-photo');
  expect(review.token).toBe(undefined);
  await editions.manage(db,station,{id,action:'reject'});
  expect(db.row.profile_cipher).toBe(null);
  expect(db.events).toEqual(['review_viewed','rejected']);
});
for(const atStation of [true,false]) {
  test('controlled printing, one-time activation and retirement at '+(atStation?'Station':'home'),async()=>{
    const db=fixture(atStation);
    await editions.manage(db,station,{id,action:'approve',inPerson:true});
    const printer=atStation?station:holder;
    await refused(()=>editions.manage(db,atStation?holder:station,{id,action:'print'}),'printer');
    const first=await editions.manage(db,printer,{id,action:'print'});
    const paper=await editions.manage(db,printer,{id,action:'print'});
    expect(paper.version).toBe(first.version+1);
    expect(JSON.parse(paper.token).version).toBe(db.row.version);
    expect(Object.keys(JSON.parse(paper.token)).sort()).toEqual(['exp','iss','purpose','ref','version']);
    expect(paper.handover.length).toBe(8);
    const activate={id,action:'activate',received:true,pin:'178452',handover:paper.handover};
    await refused(()=>editions.manage(db,station,activate),'handover');
    await refused(()=>editions.manage(db,holder,{...activate,handover:'bad'}),'handover');
    await refused(()=>editions.manage(db,holder,{...activate,pin:'12'}),'pin_format');
    await editions.manage(db,holder,activate);
    expect(db.row.state).toBe('active');
    expect(db.row.pin_hash).toBe('protected');
    expect(editions.profile(db.row).handoverHash).toBe(undefined);
    await refused(()=>editions.manage(db,holder,activate),'stage');
    await refused(()=>editions.manage(db,printer,{id,action:'print'}),'stage');
    await refused(()=>editions.manage(db,station,{id,action:'retire'}),'holder');
    await editions.manage(db,holder,{id,action:'retire'});
    expect(db.row.pin_hash).toBe(null);
    expect(db.row.profile_cipher).toBe(null);
    await refused(()=>editions.current(db,id),'card');
    expect(db.events).toEqual(['portrait_verified','print_generated','print_generated','activated','retired']);
  });
}

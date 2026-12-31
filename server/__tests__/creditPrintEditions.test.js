'use strict';

jest.mock('../services/access/featureRegistry',()=>({resolveAccess:async()=>({allowed:true})}));
jest.mock('../services/verifyCrypto',()=>({signCredential:payload=>JSON.stringify(payload)}));
jest.mock('../services/oxsteedCreditCardService',()=>({hashCardPinScrypt:async()=> 'protected'}));
jest.mock('../services/oxsteedCreditService',()=>({assertCreditRailEnabled:async()=>{}}));

const editions=require('../services/creditPrint/editions');
const privacy=require('../services/creditPrint/privacy');
const ring=require('../utils/encryptionKeyring');
const fixturePhoto='data:image/jpeg;base64,/9j/2Q==';
const original={key:process.env.OXSTEED_KEK,ring:process.env.OXSTEED_DEK_KEYRING};
beforeAll(()=>{process.env.OXSTEED_KEK='7'.repeat(64);process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'printfixture'}));});
afterAll(()=>{for(const [name,value] of [['OXSTEED_KEK',original.key],['OXSTEED_DEK_KEYRING',original.ring]])if(value===undefined)delete process.env[name];else process.env[name]=value;});
const uid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const id=uid(1),holder=uid(2),station=uid(3);
function fixture(stationPrint=true) {
  const row={id,card_id:uid(4),identity_id:uid(5),station_id:uid(6),station_print:stationPrint,
    version:1,state:'review',expires_at:new Date(Date.now()+600000),
    profile_cipher:privacy.seal(id,{name:'Example',photo:fixturePhoto})};
  const card={id:row.card_id,customer_id:holder,identity_id:row.identity_id,credential_last4:'1234',
    holder_role:'customer',wallet_currency:'HTG'};
  return {row,events:[],async query(sql,p) {
    if(sql.startsWith('SELECT c.id FROM oxsteed_credit_cards') || sql.startsWith('SELECT c.id,c.customer_id') || sql.startsWith('SELECT c.*')) return {rows:[card]};
    if(sql.includes('SELECT s.owner_user_id')) return {rows:[{owner_user_id:station}]};
    if(sql.startsWith('SELECT * FROM credit_print_editions')) return {rows:row.state==='retired'?[]:[{...row}]};
    if(sql.startsWith('SELECT e.*,c.customer_id')) return {rows:[{...row,customer_id:holder}]};
    if(sql.startsWith('INSERT INTO credit_print_events')) this.events.push(p[4]);
    else if(sql.includes("SET state='ready'")) Object.assign(row,{state:'ready',reviewed_by:p[1]});
    else if(sql.includes('SET printed_at=')) Object.assign(row,{printed_at:new Date(),profile_cipher:p[1],version:p[2]});
    else if(sql.includes("SET state='active'")) Object.assign(row,{state:'active',profile_cipher:p[1],pin_hash:p[2],pin_failures:0,locked_until:null});
    else if(sql.includes('SET pin_failures=')) Object.assign(row,{pin_failures:p[1],locked_until:p[1]>=5?new Date(Date.now()+1800000):null});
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
  expect(review.photo).toBe(fixturePhoto);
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
    expect(await editions.manage(db,holder,{...activate,handover:'bad'})).toEqual({handoverRefused:true});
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
    expect(db.events).toEqual(['portrait_verified','print_generated','print_generated','handover_refused','activated','retired']);
  });
}

test('portrait encryption is explicit identity-key v2, row-bound, tamper rejecting',()=>{
  const payload={name:'Example',photo:fixturePhoto};
  const cipher=privacy.seal(id,payload);
  expect(cipher.startsWith('v2.')).toBe(true);
  expect(cipher).not.toContain('Example');expect(cipher).not.toContain(fixturePhoto);
  expect(privacy.profile({id,profile_cipher:cipher})).toEqual(payload);
  expect(()=>privacy.profile({id:uid(17),profile_cipher:cipher})).toThrow();
  expect(()=>privacy.profile({id,profile_cipher:cipher.slice(0,-2)+'AA'})).toThrow();
  const prior=process.env.OXSTEED_DEK_KEYRING;
  delete process.env.OXSTEED_DEK_KEYRING;
  try{expect(()=>privacy.seal(id,payload)).toThrow();}finally{process.env.OXSTEED_DEK_KEYRING=prior;}
});
test('portrait normalization rejects non-JPEG, strips metadata and produces fixed dimensions',async()=>{
  const jpeg=await require('sharp')({create:{width:180,height:210,channels:3,background:'#345678'}}).withMetadata({orientation:6}).jpeg().toBuffer();
  const photo=await privacy.portrait('data:image/jpeg;base64,'+jpeg.toString('base64'));
  const metadata=await require('sharp')(Buffer.from(photo.split(',')[1],'base64')).metadata();
  expect([metadata.width,metadata.height]).toEqual([240,300]);expect(metadata.exif).toBeUndefined();
  await expect(privacy.portrait('data:image/jpeg;base64,SGVsbG8=')).rejects.toMatchObject({code:'credit_print_portrait'});
});

test('handover refusal persists and five attempts lock activation, including reprint',async()=>{
  const db=fixture(true);
  await editions.manage(db,station,{id,action:'approve',inPerson:true});
  const paper=await editions.manage(db,station,{id,action:'print'});
  const args={id,action:'activate',received:true,pin:'184562',handover:'00000000'};
  for(let i=0;i<5;i++)expect(await editions.manage(db,holder,args)).toEqual({handoverRefused:true});
  expect(db.row.pin_failures).toBe(5);
  const replaced=await editions.manage(db,station,{id,action:'print'});
  await refused(()=>editions.manage(db,holder,{...args,handover:replaced.handover}),'locked');
  db.row.locked_until=new Date(Date.now()-1000);
  expect(await editions.manage(db,holder,{...args,handover:paper.handover})).toEqual({handoverRefused:true});
  expect(await editions.manage(db,holder,{...args,handover:replaced.handover})).toEqual({state:'active'});
  expect(db.row.pin_failures).toBe(0);expect(db.row.locked_until).toBe(null);
});

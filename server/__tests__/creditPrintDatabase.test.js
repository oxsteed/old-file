'use strict';

// Optional disposable PostgreSQL engine, following the shipping-address tests.
// This suite never reads a database URL. The ledger boundary is synthetic.
const fs=require('node:fs');
const path=require('node:path');
const pglite=process.env.CREDIT_PRINT_PGLITE_MODULE;
jest.mock('../middleware/featureFlags',()=>({envFlagEnabled:()=>true}));
jest.mock('../services/access/featureRegistry',()=>({
  isLevelOn:()=>true,resolveAccess:async()=>({allowed:true})
}));
jest.mock('../services/verifyCrypto',()=>({
  signCredential:value=>JSON.stringify(value),
  verifyCredentialToken:value=>({valid:true,payload:JSON.parse(value)})
}));
jest.mock('../utils/encryption',()=>({encrypt:v=>v,decrypt:v=>v}));
jest.mock('../services/oxsteedCreditCardService',()=>({
  hashCardPinScrypt:async()=> 'fixture',verifyScryptPinHash:async(_,pin)=>pin==='194682',
  assertCardSpendLimits:async()=>{}
}));
jest.mock('../services/creditParticipantService',()=>({
  resolveParticipant:async db=>({participant:(await db.query('SELECT * FROM credit_participants')).rows[0],
    agreement:{},partner:{id:'8',settlement_currency_code:'HTG'}}),
  assertParticipantActive:()=>{},assertSurfaceAllowed:()=>{}
}));
jest.mock('../services/oxsteedCreditService',()=>({
  assertCreditRailEnabled:async()=>{},
  refundCreditInTransaction:async(_,args)=>({transaction:{id:'refund',referenceId:args.purchaseTransactionId,
    currencyCode:'HTG',amountCents:args.amountCents,status:'posted'}})
}));
jest.mock('../services/creditSpendAdapter',()=>({
  spendWithCreditInTransaction:async(db,args)=>{
    await db.query('INSERT INTO fixture_spend VALUES ($1)',[args.idempotencyKey]);
    return {purchase:{transaction:{id:'payment',status:'posted',transactionType:'purchase',
      debitAccountId:'12',partnerId:'8',currencyCode:args.currency,amountCents:args.amountCents,
      referenceId:args.referenceId,referenceType:args.referenceType}}};
  }
}));

(pglite?test:test.skip)('apply both migrations and transact a Station issue, HTG sale, retry, refund and closeout',async()=>{
  const {PGlite}=require(pglite);
  const db=new PGlite();
  const editions=require('../services/creditPrint/editions');
  const sales=require('../services/creditPrint/sales');
  const uid=n=>'99999999-9999-4999-8999-'+String(n).padStart(12,'0');
  const holder=uid(1),agent=uid(2),cashier=uid(3),cardId=uid(4),stationId=uid(5),id=uid(6),participantId=uid(7);
  const before=process.env.OXSTEED_PRINT_TERMINALS;
  const tx=(fn,...args)=>db.transaction(client=>fn(client,...args));
  try {
    process.env.OXSTEED_PRINT_TERMINALS=JSON.stringify([{id:'ht',cashierId:cashier,participantId,name:'Example',refund:true}]);
    await db.exec(`
      CREATE TABLE users(id uuid PRIMARY KEY,role text DEFAULT 'customer',is_active boolean DEFAULT true,
        is_banned boolean,is_suspended boolean,suspended_until timestamptz,is_restricted boolean,deleted_at timestamptz);
      CREATE TABLE user_restrictions(user_id uuid,is_active boolean,expires_at timestamptz,restriction_type text);
      CREATE TABLE businesses(id uuid PRIMARY KEY,user_id uuid);
      CREATE TABLE business_members(business_id uuid,member_id uuid,status text);
      CREATE TABLE credit_stations(id uuid PRIMARY KEY,name text,owner_user_id uuid,status text);
      CREATE TABLE credit_participants(id uuid PRIMARY KEY,business_id uuid,user_id uuid,participant_type text,status text);
      CREATE TABLE verify_identities(id uuid PRIMARY KEY,user_id uuid,display_name text,entity_type text,status text,tier int);
      CREATE TABLE oxsteed_credit_accounts(id bigint PRIMARY KEY,customer_id uuid,account_type text,currency_code text,status text);
      CREATE TABLE oxsteed_credit_cards(id uuid PRIMARY KEY,customer_id uuid,account_id bigint,status text,
        credential_hash text,credential_last4 text,expires_at timestamptz,pin_locked_until timestamptz,last_used_at timestamptz);
      CREATE TABLE fixture_spend(k text PRIMARY KEY);
      INSERT INTO users(id) VALUES ('${holder}'),('${agent}'),('${cashier}');
      INSERT INTO credit_stations VALUES ('${stationId}','Station','${agent}','active');
      INSERT INTO credit_participants VALUES ('${participantId}',NULL,'${cashier}','qr_merchant','active');
      INSERT INTO verify_identities VALUES ('${uid(8)}','${holder}','Sample','person','active',1);
      INSERT INTO oxsteed_credit_accounts VALUES (12,'${holder}','customer_wallet','HTG','active');
      INSERT INTO oxsteed_credit_cards VALUES ('${cardId}','${holder}',12,'active','test','0123',NULL,NULL,NULL);
    `);
    for(const file of ['20261231184527_credit_print_edition.sql','20261231185641_credit_print_reservations.sql']) {
      await db.exec(fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8'));
    }
    const jpeg=await require('sharp')({create:{width:180,height:200,channels:3,background:'#345678'}}).jpeg().toBuffer();
    const photo='data:image/jpeg;base64,'+jpeg.toString('base64');
    await tx(editions.request,holder,{id,cardId,stationId,photo,consent:true,stationPrint:true});
    expect((await tx(editions.list,agent)).jobs[0].id).toBe(id);
    await tx(editions.manage,agent,{id,action:'approve',inPerson:true});
    const paper=await tx(editions.manage,agent,{id,action:'print'});
    await tx(editions.manage,holder,{id,action:'activate',received:true,handover:paper.handover,pin:'194682'});
    const scan={id:uid(9),token:paper.token,terminal:'ht',amountMinor:1500,currencyCode:'HTG'};
    const start=await tx(sales.scan,cashier,scan);
    expect(start.state).toBe('photo');
    expect((await tx(sales.history,holder)).sales).toHaveLength(0);
    await tx(sales.decide,cashier,{...start,action:'match'});
    const sale=(await tx(sales.history,holder)).sales[0];
    expect((await tx(sales.approve,holder,{...sale,pin:'000000'})).refused).toBe(true);
    expect((await db.query('SELECT pin_failures FROM credit_print_editions')).rows[0].pin_failures).toBe(1);
    const paid=await tx(sales.approve,holder,{...sale,pin:'194682'});
    expect((await tx(sales.approve,holder,sale)).transactionId).toBe(paid.transactionId);
    expect((await db.query('SELECT * FROM fixture_spend')).rows).toHaveLength(1);
    expect((await tx(sales.history,cashier)).sales[0].state).toBe('paid');
    await tx(sales.refund,cashier,{...paid,reason:'Return'});
    const report=await tx(sales.closeout,cashier,{terminal:'ht',from:new Date(Date.now()-86400000),to:new Date(Date.now()+86400000)});
    expect(Number(report.totals[0].net)).toBe(0);
    expect(Number(report.totals[0].refunds)).toBe(1500);
    await tx(editions.manage,holder,{id,action:'retire'});
    await expect(tx(sales.scan,cashier,{...scan,id:uid(10)})).rejects.toMatchObject({code:'credit_print_card'});
  } finally {
    if(before===undefined) delete process.env.OXSTEED_PRINT_TERMINALS;
    else process.env.OXSTEED_PRINT_TERMINALS=before;
    await db.close();
  }
},60000);

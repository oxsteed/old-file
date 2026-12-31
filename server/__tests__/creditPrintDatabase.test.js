'use strict';

// Optional disposable PostgreSQL engine, following the shipping-address tests.
// This suite never reads a database URL. The ledger boundary is synthetic.
const fs=require('node:fs');
const ring=require('../utils/encryptionKeyring');
let originalKey,originalRing;
beforeAll(()=>{originalKey=process.env.OXSTEED_KEK;originalRing=process.env.OXSTEED_DEK_KEYRING;process.env.OXSTEED_KEK='8'.repeat(64);process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'printdbfixture'}));});
afterAll(()=>{for(const [name,value] of [['OXSTEED_KEK',originalKey],['OXSTEED_DEK_KEYRING',originalRing]])if(value===undefined)delete process.env[name];else process.env[name]=value;});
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
// Synthetic ledger boundary; the native suite verifies exact transactional merchant outbox rows.
jest.mock('../services/creditPrint/merchantNotices',()=>({enqueueMerchantNotice:async()=>{}}));
jest.mock('../services/creditPrint/receipts',()=>({enrichReceipt:async(_db,_row,receipt)=>receipt,closeoutAdjustments:async(db,{terminalId,cashierId,participantId,from,to})=>{const {rows}=await db.query(`WITH moves AS (SELECT currency_code,amount_minor gross,0::bigint refunds FROM credit_print_sales WHERE terminal_id=$1 AND cashier_id=$2 AND participant_id=$3 AND paid_at >= $4 AND paid_at < $5 UNION ALL SELECT currency_code,0::bigint,amount_minor FROM credit_print_sales WHERE terminal_id=$1 AND cashier_id=$2 AND participant_id=$3 AND refunded_at >= $4 AND refunded_at < $5) SELECT currency_code currency,sum(gross) gross,sum(refunds) refunds,sum(gross-refunds) net FROM moves GROUP BY currency_code`,[terminalId,cashierId,participantId,from,to]);return {totals:rows,reconciliationRequiredCount:0};}}));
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
      CREATE TABLE businesses(id uuid PRIMARY KEY,user_id uuid,is_active boolean DEFAULT true,deleted_at timestamptz);
      CREATE TABLE business_members(id uuid DEFAULT gen_random_uuid(),business_id uuid,member_id uuid,status text,access_valid_until timestamptz);
      CREATE TABLE credit_stations(id uuid PRIMARY KEY,name text,owner_user_id uuid,status text,
        training_completed_at timestamptz,identity_verified_at timestamptz);
      CREATE TABLE credit_participants(id uuid PRIMARY KEY,business_id uuid,user_id uuid,participant_type text,status text);
      CREATE TABLE verify_identities(id uuid PRIMARY KEY,user_id uuid,display_name text,entity_type text,status text,tier int);
      CREATE TABLE oxsteed_credit_accounts(id bigint PRIMARY KEY,customer_id uuid,account_type text,currency_code text,status text);
      CREATE TABLE oxsteed_credit_cards(id uuid PRIMARY KEY,customer_id uuid,account_id bigint,status text,
        credential_hash text,credential_last4 text,expires_at timestamptz,pin_locked_until timestamptz,last_used_at timestamptz);
      CREATE TABLE oxsteed_credit_holds(id uuid PRIMARY KEY,customer_id uuid,account_id bigint,amount_cents bigint,currency_code text,reference_type text,reference_id text,purpose text,metadata jsonb,status text,expires_at timestamptz);
      CREATE TABLE credit_print_terminals(id text PRIMARY KEY,cashier_id uuid,participant_id uuid,merchant_name text,refund_allowed boolean,reserve_caps jsonb,pad_hash text,state text,revision integer);
      CREATE TABLE credit_print_terminal_pad_digests(pad_hash text PRIMARY KEY,terminal_id text);
      CREATE TABLE fixture_spend(k text PRIMARY KEY);
      INSERT INTO users(id) VALUES ('${holder}'),('${agent}'),('${cashier}');
      INSERT INTO credit_stations VALUES ('${stationId}','Station','${agent}','active',NULL,now());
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
    const apply=()=>tx(editions.request,holder,{id,cardId,stationId,photo,consent:true,stationPrint:true});
    expect((await tx(editions.list,holder)).stations).toHaveLength(0);
    await expect(apply()).rejects.toMatchObject({code:'credit_print_station'});
    await db.query('UPDATE credit_stations SET training_completed_at=now() WHERE id=$1',[stationId]);
    await apply();
    await db.query('UPDATE credit_stations SET identity_verified_at=NULL WHERE id=$1',[stationId]);
    expect((await tx(editions.list,agent)).jobs).toHaveLength(0);
    await expect(tx(editions.manage,agent,{id,action:'review'})).rejects.toMatchObject({code:'credit_print_station'});
    await db.query('UPDATE credit_stations SET identity_verified_at=now() WHERE id=$1',[stationId]);
    expect((await tx(editions.list,agent)).jobs[0].id).toBe(id);
    await tx(editions.manage,agent,{id,action:'approve',inPerson:true});
    const paper=await tx(editions.manage,agent,{id,action:'print'});
    const activate=()=>tx(editions.manage,holder,{id,action:'activate',received:true,handover:paper.handover,pin:'194682'});
    await db.query('UPDATE users SET is_restricted=true WHERE id=$1',[agent]);
    await expect(activate()).rejects.toMatchObject({code:'credit_print_station'});
    await db.query('UPDATE users SET is_restricted=false WHERE id=$1',[agent]);
    await db.query('UPDATE credit_stations SET owner_user_id=$1 WHERE id=$2',[cashier,stationId]);
    await expect(activate()).rejects.toMatchObject({code:'credit_print_station'});
    await expect(tx(editions.manage,cashier,{id,action:'print'})).rejects.toMatchObject({code:'credit_print_station'});
    await db.query('UPDATE credit_stations SET owner_user_id=$1 WHERE id=$2',[agent,stationId]);
    await activate();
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

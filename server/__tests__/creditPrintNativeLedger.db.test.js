'use strict';
// Actual disposable migrated PostgreSQL, actual Credit ledger/hold/spend
// adapter and real signing/encryption/PIN primitives. No provider calls.
// Only notification delivery is mocked (transactional outbox remains real).
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const url=process.env.CREDIT_PRINT_TEST_DATABASE_URL||'';
if(url){
  let parsed;try{parsed=new URL(url);}catch{throw Error('Invalid explicit printed Credit database URL');}
  if(process.env.NODE_ENV!=='test'||parsed.search||parsed.hash||!['postgres:','postgresql:'].includes(parsed.protocol)||!['127.0.0.1','localhost','::1','[::1]'].includes(parsed.hostname)||!['/credit_print_ledger_test','/credit_statement_test'].includes(parsed.pathname))
    throw Error('Printed Credit requires its own explicitly isolated loopback credit_print_ledger_test database');
}else if(process.env.CREDIT_PRINT_REQUIRE_DB_TESTS==='true')throw Error('Printed Credit isolated database URL is required');
if(url)process.env.DATABASE_URL=url;
const describeNative=url?describe:describe.skip;
const crypto=require('node:crypto');
jest.setTimeout(180000);
describeNative('Printed Credit real journal and reservations',()=>{
  let pool,credit,editions,sales,rules,tx,admin,station,access;
  const cases={},changedEnv={};
  const env=(key,value)=>{changedEnv[key]=process.env[key];process.env[key]=value;};
  const newUser=async(role='customer')=>{
    const id=crypto.randomUUID();
    await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,didit_status,didit_verified_at,didit_document_country)
      VALUES($1,$2,'synthetic-unusable','Fixture','Printed',$3,true,'verified',NOW(),'HT')`,[id,id+'@example.invalid',role]);
    return id;
  };
  async function prepare(currency){
    const holder=await newUser(),cashier=await newUser();
    // Licensed/invite-only policies remain in force; admit only these
    // synthetic fixture principals, rather than mocking the registry.
    for(const actor of [holder,cashier])for(const feature of ['creditWallet','qrCredit']){
      await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES($1,$2,'admin',$3,NOW()+INTERVAL '1 day')",[feature,actor,admin]);
      access.invalidateUser(actor);
    }
    expect(await access.resolveAccess('qrCredit',{id:cashier})).toMatchObject({allowed:true});

    const {rows:[business]}=await pool.query("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic Printed Merchant') RETURNING id",[cashier]);
    const {rows:[partner]}=await pool.query("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active',$2,$3) RETURNING id",[business.id,currency,admin]);
    await pool.query(`INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by)
      VALUES($1,1,'active',NOW()-INTERVAL '1 day','{qr}','{}',false,$2,$2)`,[partner.id,admin]);
    const {rows:[participant]}=await pool.query(`INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces)
      VALUES($1,'qr_merchant',$2,'active',true,NOW(),'{qr}') RETURNING id`,[partner.id,business.id]);
    await credit.loadCustomerCredit({customerId:holder,amountCents:100000,currencyCode:currency,idempotencyKey:'fixture-load-'+holder,actorUserId:admin,reason:'Disposable native fixture',referenceType:'test_seed',referenceId:holder});
    const {rows:[wallet]}=await pool.query("SELECT id FROM oxsteed_credit_accounts WHERE customer_id=$1 AND account_type='customer_wallet' AND currency_code=$2",[holder,currency]);
    const {rows:[card]}=await pool.query(`INSERT INTO oxsteed_credit_cards(customer_id,account_id,card_type,status,credential_hash,credential_last4,expires_at)
      VALUES($1,$2,'virtual','active',$3,'4242',NOW()+INTERVAL '1 year') RETURNING id`,[holder,wallet.id,crypto.randomBytes(32).toString('hex')]);
    await pool.query("INSERT INTO verify_identities(user_id,oxsteed_id,entity_type,tier,status,display_name,country_code) VALUES($1,$2,'person',1,'active','Synthetic Holder','HT')",[holder,'OX-FIX-'+holder.replace(/-/g,'').slice(0,12)]);
    const terminal='print-fixture-'+currency.toLowerCase()+'-'+crypto.randomBytes(4).toString('hex');
    const padToken=crypto.randomBytes(32).toString('base64url'),padHash=crypto.createHash('sha256').update(padToken).digest('hex');
    const merchant='Synthetic '+currency;
    await pool.query(`INSERT INTO credit_print_terminals(id,cashier_id,participant_id,merchant_name,refund_allowed,reserve_caps,pad_hash,created_by)
      VALUES($1,$2,$3,$4,true,$5::jsonb,$6,$7)`,[terminal,cashier,participant.id,merchant,JSON.stringify({[currency]:{ticket:10000,day:50000}}),padHash,admin]);
    await pool.query('INSERT INTO credit_print_terminal_pad_digests(pad_hash,terminal_id) VALUES($1,$2)',[padHash,terminal]);
    const editionId=crypto.randomUUID();
    const image=await require('sharp')({create:{width:180,height:200,channels:3,background:'#345678'}}).jpeg().toBuffer();
    await tx(editions.request,holder,{id:editionId,cardId:card.id,stationId:station,photo:'data:image/jpeg;base64,'+image.toString('base64'),consent:true,stationPrint:true});
    await tx(editions.manage,stationOwner,{id:editionId,action:'approve',inPerson:true});
    const printed=await tx(editions.manage,stationOwner,{id:editionId,action:'print'});
    await tx(editions.manage,holder,{id:editionId,action:'activate',received:true,handover:printed.handover,pin:'194682'});
    return {currency,holder,cashier,businessId:business.id,partnerId:String(partner.id),participantId:participant.id,walletId:String(wallet.id),cardId:card.id,editionId,terminal,padToken,merchant,token:printed.token};
  }
  let stationOwner;
  beforeAll(async()=>{
    pool=require('../db');
    const {rows:[identity]}=await pool.query('SELECT current_database() AS name');
    if(!['credit_print_ledger_test','credit_statement_test'].includes(identity?.name))throw Error('Printed Credit database identity mismatch');
    credit=require('../services/oxsteedCreditService');editions=require('../services/creditPrint/editions');sales=require('../services/creditPrint/sales');rules=require('../services/creditPrint/rules');access=require('../services/access/featureRegistry');
    const {withTransaction}=require('../utils/transaction');tx=(fn,...args)=>withTransaction(pool,c=>fn(c,...args),'print_native_fixture');
    const kek=crypto.randomBytes(32).toString('hex');
    env('OXSTEED_KEK',kek);
    env('OXSTEED_DEK_KEYRING',JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:kek,version:'printnative'})));
    const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
    env('VERIFY_CREDENTIAL_PRIVATE_KEY_PEM',privateKey.export({type:'pkcs8',format:'pem'}));env('VERIFY_CREDENTIAL_PUBLIC_KEY_PEM',publicKey.export({type:'spki',format:'pem'}));
    env('QR_CREDIT_ENABLED','true');env('OXSTEED_PRINT_CREDIT_ENABLED','true');env('OXSTEED_PRINT_TERMINALS','[]');
    admin=await newUser('admin');stationOwner=await newUser();
    await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
    await pool.query("INSERT INTO platform_features(key,sector,access_level,requires_license) VALUES('creditWallet','money','public',false),('qrCredit','money','public',false) ON CONFLICT(key) DO UPDATE SET access_level='public'");
    await pool.query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");
    await pool.query("UPDATE platform_feature_countries SET countries='{}' WHERE feature_key IN ('creditWallet','qrCredit')");
    access.invalidate();await access.getRegistry();
    const {rows:[s]}=await pool.query("INSERT INTO credit_stations(owner_user_id,name,country_code,status,latitude,longitude,training_completed_at,identity_verified_at) VALUES($1,'Synthetic station','HT','active',18.5,-72.3,NOW(),NOW()) RETURNING id",[stationOwner]);station=s.id;
    for(const currency of ['USD','HTG'])cases[currency]=await prepare(currency);
  });
  afterAll(async()=>{for(const [k,v] of Object.entries(changedEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();});
  async function begin(f,amount=825){
    const input={id:crypto.randomUUID(),token:f.token,terminal:f.terminal,amountMinor:amount,currencyCode:f.currency};
    const opened=await tx(sales.scan,f.cashier,input);expect(opened.state).toBe('photo');
    const matched=await tx(sales.decide,f.cashier,{...opened,action:'match'});
    expect(matched.state).toBe('confirm');return matched;
  }
  const approve=(f,s,operation='pay')=>tx(async db=>sales.approve(db,null,{...s,pin:'194682'},await rules.padFor(db,f.padToken),operation));
  async function balance(f){const {rows:[r]}=await pool.query("SELECT balance_cents,reserved_cents FROM oxsteed_credit_accounts WHERE id=$1",[f.walletId]);return {balance:Number(r.balance_cents),reserved:Number(r.reserved_cents)};}
  async function payable(f){const {rows:[r]}=await pool.query("SELECT balance_cents FROM oxsteed_credit_accounts WHERE account_type='partner_payable' AND partner_id=$1 AND currency_code=$2",[f.partnerId,f.currency]);return Number(r?.balance_cents||0);}
  async function purchases(s){const {rows}=await pool.query("SELECT * FROM oxsteed_credit_transactions WHERE reference_type='credit_print_sale' AND reference_id=$1 AND transaction_type='purchase' AND status='posted'",[s.id]);return rows;}
  async function notices(s){const {rows}=await pool.query('SELECT event_type,recipient_user_id,transaction_id FROM credit_print_merchant_notices WHERE sale_id=$1 ORDER BY event_type',[s.id]);return rows;}
  test('paired-device readiness returns only current merchant binding; no sale or wallet changes',async()=>{
    for(const f of Object.values(cases)){
      const before=await balance(f), count=(await pool.query('SELECT COUNT(*) FROM credit_print_sales WHERE terminal_id=$1',[f.terminal])).rows[0].count;
      expect(await tx(async db=>sales.padReadiness(db,await rules.padFor(db,f.padToken)))).toEqual({terminal:f.terminal,paired:true,currencyCode:f.currency,reservationConfigured:true});
      expect(await balance(f)).toEqual(before);
      expect((await pool.query('SELECT COUNT(*) FROM credit_print_sales WHERE terminal_id=$1',[f.terminal])).rows[0].count).toBe(count);
      await expect(tx(async db=>sales.padReadiness(db,await rules.padFor(db,'x'.repeat(43))))).rejects.toMatchObject({code:'credit_print_terminal'});
    }
  });
  test.each(['USD','HTG'])('%s online sale exact recovery, concurrent approval and refund post once',async currency=>{
    const f=cases[currency],s=await begin(f),w=await balance(f),p=await payable(f);
    const [first,second]=await Promise.all([tx(sales.approve,f.holder,{...s,pin:'194682'}),tx(sales.approve,f.holder,{...s,pin:'194682'})]);
    expect(first.transactionId).toBe(second.transactionId);expect(first.state).toBe('paid');
    const [journal]=await purchases(s);expect(await purchases(s)).toHaveLength(1);expect(journal).toMatchObject({currency_code:currency,amount_cents:String(s.amountMinor),debit_account_id:f.walletId,partner_id:f.partnerId});
    expect(await balance(f)).toEqual({balance:w.balance-s.amountMinor,reserved:w.reserved});expect(await payable(f)).toBe(p+s.amountMinor);
    // Simulate a lost HTTP response after COMMIT: recover by exact inputs and by receipt.
    expect((await tx(sales.approve,f.holder,s)).transactionId).toBe(first.transactionId);
    expect((await tx(sales.lookup,f.holder,{id:s.id})).found.transactionId).toBe(first.transactionId);
    const {rows:entries}=await pool.query("SELECT entry_side,amount_cents FROM oxsteed_credit_transaction_entries WHERE transaction_id=$1 ORDER BY entry_side",[journal.id]);expect(entries.map(x=>[x.entry_side,Number(x.amount_cents)])).toEqual([['credit',s.amountMinor],['debit',s.amountMinor]]);
    const [r1,r2]=await Promise.all([tx(sales.refund,f.cashier,{...first,reason:'Synthetic return'}),tx(sales.refund,f.cashier,{...first,reason:'Synthetic return'})]);
    expect(r1.refundId).toBe(r2.refundId);expect(r1.state).toBe('refunded');expect(await balance(f)).toEqual(w);expect(await payable(f)).toBe(p);
    expect(await notices(s)).toEqual([{event_type:'paid',recipient_user_id:f.cashier,transaction_id:first.transactionId},{event_type:'refunded',recipient_user_id:f.cashier,transaction_id:r1.refundId}]);
    const close=await tx(sales.closeout,f.cashier,{terminal:f.terminal,from:new Date(Date.now()-3600000),to:new Date(Date.now()+3600000)});
    const totals=close.totals.find(r=>r.currency===currency);expect(Number(totals.gross)).toBe(s.amountMinor);expect(Number(totals.refunds)).toBe(s.amountMinor);expect(Number(totals.net)).toBe(0);
  });
  test.each(['USD','HTG'])('%s genuine hold reserve/capture, concurrent retry, cancellation and worker expiry',async currency=>{
    const f=cases[currency],s=await begin(f,725),w=await balance(f),p=await payable(f);
    const [a,b]=await Promise.all([approve(f,s,'reserve'),approve(f,s,'reserve')]);
    expect(a.state).toBe('reserved');expect(a.ticket).toBe(b.ticket);expect(await balance(f)).toEqual({balance:w.balance,reserved:w.reserved+725});expect(await payable(f)).toBe(p);expect(await purchases(s)).toHaveLength(0);expect(await notices(s)).toHaveLength(0);
    const [paid,paidRetry]=await Promise.all([approve(f,a,'capture'),approve(f,a,'capture')]);expect(paid.state).toBe('paid');expect(paid.transactionId).toBe(paidRetry.transactionId);expect(await purchases(s)).toHaveLength(1);expect(await balance(f)).toEqual({balance:w.balance-725,reserved:w.reserved});expect(await payable(f)).toBe(p+725);
    expect(await notices(s)).toEqual([{event_type:'paid',recipient_user_id:f.cashier,transaction_id:paid.transactionId}]);
    const {rows:[captured]}=await pool.query("SELECT h.status,h.capture_actor_type,h.captured_by FROM oxsteed_credit_holds h JOIN credit_print_sales s ON s.hold_id=h.id::text WHERE s.id=$1",[s.id]);expect(captured).toMatchObject({status:'captured',capture_actor_type:'system',captured_by:null});
    const cancel=await begin(f,300);await approve(f,cancel,'reserve');
    await tx(sales.decide,f.holder,{id:cancel.id,action:'cancel'});expect(await balance(f)).toEqual({balance:w.balance-725,reserved:w.reserved});expect(await purchases(cancel)).toHaveLength(0);expect(await notices(cancel)).toHaveLength(0);
    const released=await begin(f,200);await approve(f,released,'reserve');
    const {rows:[hold]}=await pool.query('SELECT hold_id FROM credit_print_sales WHERE id=$1',[released.id]);
    await tx(credit.releaseCreditHoldSystemInTransaction,{holdId:hold.hold_id,reason:'Synthetic external release'});
    expect((await tx(sales.lookup,f.holder,{id:released.id})).found.state).toBe('cancelled');
    await expect(approve(f,released,'reserve')).rejects.toMatchObject({code:'credit_print_reservation'});
    expect(await balance(f)).toEqual({balance:w.balance-725,reserved:w.reserved});
    // Actual 15-minute reservation code with synthetic application clock:
    // create a near-expiry real hold without mutating immutable DB rows.
    const ex=await begin(f,150);const realNow=Date.now.bind(Date);
    const spy=jest.spyOn(Date,'now').mockImplementation(()=>realNow()-15*60000+5000);
    let exp;try{exp=await approve(f,ex,'reserve');}finally{spy.mockRestore();}
    expect(exp.state).toBe('reserved');await new Promise(r=>setTimeout(r,5500));
    const expired=await credit.expireCreditHolds({limit:200});expect(expired.count).toBeGreaterThanOrEqual(1);
    expect((await tx(sales.lookup,f.holder,{id:ex.id})).found.state).toBe('expired');expect(await balance(f)).toEqual({balance:w.balance-725,reserved:w.reserved});expect(await purchases(ex)).toHaveLength(0);expect(await notices(ex)).toHaveLength(0);
    await expect(approve(f,exp,'capture')).rejects.toMatchObject({code:'credit_print_stage'});
  });
  test('external refund and a real customer dispute reconcile to immutable purchase without duplicate refund',async()=>{
    const f=cases.USD,s=await begin(f,500);const paid=await tx(sales.approve,f.holder,{...s,pin:'194682'});
    const before=await balance(f);
    await tx(credit.refundCreditInTransaction,{purchaseTransactionId:paid.transactionId,amountCents:125,idempotencyKey:'external-'+s.id,actorUserId:admin,reason:'Synthetic partial external refund'});
    expect((await balance(f)).balance).toBe(before.balance+125);
    await expect(tx(sales.refund,f.cashier,{...paid,reason:'Full terminal return'})).rejects.toMatchObject({code:'credit_refund_exceeds_purchase'});
    const dispute=await credit.openCreditDispute({customerId:f.holder,transactionId:paid.transactionId,reasonCode:'service_not_received',description:'Synthetic dispute',actorUserId:f.holder,idempotencyKey:'dispute-'+s.id});
    expect(dispute.dispute.transactionId).toBe(paid.transactionId);
    const {rows:[row]}=await pool.query("SELECT status,transaction_id FROM oxsteed_credit_disputes WHERE id=$1",[dispute.dispute.id]);expect(row).toMatchObject({status:'open',transaction_id:paid.transactionId});
    expect(await purchases(s)).toHaveLength(1);
    const partial=(await tx(sales.lookup,f.holder,{id:s.id})).found;
    const padReceipt=()=>tx(async db=>sales.padReview(db,await rules.padFor(db,f.padToken),s.id));
    expect(await padReceipt()).toMatchObject({state:'partially_refunded',totalRefundMinor:125,merchantNetMinor:375});
    expect(partial).toMatchObject({state:'partially_refunded',totalRefundMinor:125,externalRefundMinor:125,merchantNetMinor:375,disputeStatus:'open',reconciliationRequired:false});
    // Closeout reads canonical ledger movements, not sale.refunded_at alone.
    const report=await tx(sales.closeout,f.cashier,{terminal:f.terminal,from:new Date(Date.now()-3600000),to:new Date(Date.now()+3600000)});
    const totals=report.totals.find(r=>r.currency==='USD');expect(Number(totals.externalRefunds)).toBe(125);expect(Number(totals.net)).toBe(Number(totals.gross)-Number(totals.refunds));
    // A platform-funded award is a separate adjustment, not a merchant refund.
    await tx(credit.refundCreditInTransaction,{purchaseTransactionId:paid.transactionId,amountCents:375,idempotencyKey:'external-rest-'+s.id,actorUserId:admin,reason:'Synthetic completion of external refund'});
    const disputeSvc=require('../services/oxsteedCreditDisputeService');
    await disputeSvc.resolveDisputeWithCompensation({disputeId:dispute.dispute.id,adminId:admin,decision:'in_review',reason:'Synthetic review'});
    await disputeSvc.resolveDisputeWithCompensation({disputeId:dispute.dispute.id,adminId:admin,decision:'resolved_customer',reason:'Synthetic adjudication',compensationCents:50});
    const final=(await tx(sales.lookup,f.holder,{id:s.id})).found;
    expect(await padReceipt()).toMatchObject({state:'refunded',totalRefundMinor:500,externalRefundMinor:500,merchantNetMinor:0});
    expect(final).toMatchObject({state:'refunded',totalRefundMinor:500,externalRefundMinor:500,merchantNetMinor:0,disputeCreditMinor:50,disputeStatus:'resolved_customer',reconciliationRequired:false});
    // Revoked terminal can no longer spend; holder's exact committed receipt remains recoverable.
    await pool.query("UPDATE credit_print_terminals SET state='revoked',revoked_at=NOW(),pad_hash=NULL WHERE id=$1",[f.terminal]);
    expect((await tx(sales.approve,f.holder,paid)).transactionId).toBe(paid.transactionId);
    await expect(tx(sales.scan,f.cashier,{id:crypto.randomUUID(),token:f.token,terminal:f.terminal,amountMinor:1,currencyCode:f.currency})).rejects.toMatchObject({code:'credit_print_terminal'});
  });
  test('expired business membership cannot initiate a printed sale; ledger entry chains reconcile exactly',async()=>{
    const f=cases.HTG,employee=await newUser();
    for(const feature of ['creditWallet','qrCredit'])await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES($1,$2,'admin',$3,NOW()+INTERVAL '1 day')",[feature,employee,admin]);
    access.invalidateUser(employee);
    await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at,access_valid_until) VALUES($1,$2,$3,$4,'employee','active',NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day')",[f.businessId,f.cashier,employee,employee+'@example.invalid']);
    const id='expired-'+crypto.randomBytes(4).toString('hex');
    await pool.query('INSERT INTO credit_print_terminals(id,cashier_id,participant_id,merchant_name,created_by) VALUES($1,$2,$3,$4,$5)',[id,employee,f.participantId,'Expired employee fixture',admin]);
    const before=await balance(f);
    await expect(tx(sales.scan,employee,{id:crypto.randomUUID(),token:f.token,terminal:id,amountMinor:100,currencyCode:f.currency})).rejects.toMatchObject({code:'credit_print_merchant'});
    expect(await balance(f)).toEqual(before);
    for(const fixture of Object.values(cases)){
      const {rows:accounts}=await pool.query("SELECT * FROM oxsteed_credit_accounts WHERE id=$1 OR (account_type='partner_payable' AND partner_id=$2 AND currency_code=$3)",[fixture.walletId,fixture.partnerId,fixture.currency]);
      for(const account of accounts){
        const {rows:entries}=await pool.query("SELECT e.*,t.transaction_type,t.currency_code FROM oxsteed_credit_transaction_entries e JOIN oxsteed_credit_transactions t ON t.id=e.transaction_id WHERE e.account_id=$1 ORDER BY e.sequence",[account.id]);
        let running=0,previous=null,sequence=0;
        for(const e of entries){
          running+=Number(e.amount_cents)*(e.entry_side==='credit'?1:-1);sequence++;
          expect(Number(e.sequence)).toBe(sequence);expect(Number(e.balance_after_cents)).toBe(running);expect(e.previous_entry_hash).toBe(previous);
          expect(e.entry_hash).toBe(credit.computeEntryHash({transactionId:e.transaction_id,transactionType:e.transaction_type,accountId:Number(e.account_id),entrySide:e.entry_side,amountCents:Number(e.amount_cents),balanceAfterCents:running,currencyCode:e.currency_code,sequence,previousEntryHash:previous,metadata:e.metadata},e.hash_key_version));
          previous=e.entry_hash;
        }
        expect(Number(account.balance_cents)).toBe(running);expect(Number(account.ledger_version)).toBe(sequence);expect(account.last_entry_hash).toBe(previous);expect(Number(account.reserved_cents)).toBe(0);
      }
    }
  });
});

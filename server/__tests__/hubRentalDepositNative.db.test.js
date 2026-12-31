'use strict';
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const url=process.env.HUB_DEPOSIT_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_deposit_test')throw Error('Disposable local hub_deposit_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_DEPOSIT_REQUIRE_DB_TESTS==='true')throw Error('Hub deposit isolated database URL required');
(url?describe:describe.skip)('Hub refundable rental deposit native ledger',()=>{
 let pool,svc,credit,finance,ops,merchantRuntime,operatorRuntime,admin,reviewer,settler,merchant,operator,other,business,operatorBusiness,partner,tenant,client,warehouse,site,resource,rate;
 const old={};const set=(k,v)=>{if(!Object.hasOwn(old,k))old[k]=process.env[k];process.env[k]=v;};
 const id=()=>crypto.randomUUID();
 const row=async(q,a=[])=>{const {rows}=await pool.query(q,a);return rows[0];};
 const user=async(role='customer')=>{const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'fixture','Deposit','Fixture',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;};
 const tx=(fn,args)=>require('../utils/transaction').withTransaction(pool,db=>fn(db,args),'hub_deposit_test');
 const wallet=async()=>{const r=await row("SELECT id,balance_cents,reserved_cents FROM oxsteed_credit_accounts WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='HTG'",[merchant]);return [Number(r.balance_cents),Number(r.reserved_cents)];};
 const payable=async()=>Number((await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE account_type='partner_payable' AND partner_id=$1 AND currency_code='HTG'",[partner]))?.balance_cents||0);
 let roles=[];
 beforeAll(async()=>{
  pool=require('../db');expect((await row('SELECT current_database() db')).db).toBe('hub_deposit_test');
  svc=require('../services/hubRentalDepositService');credit=require('../services/oxsteedCreditService');finance=require('../services/hubFinanceService');ops=require('../services/hubOperationsService');
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');set('OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED','true');
  admin=await user('admin');reviewer=await user('super_admin');settler=await user('super_admin');merchant=await user();operator=await user();other=await user();
  await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
  await pool.query("INSERT INTO platform_features(key,sector,access_level,requires_license) VALUES('creditWallet','money','public',false) ON CONFLICT(key) DO UPDATE SET access_level='public'");
  await pool.query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");await pool.query("UPDATE platform_feature_countries SET countries='{}' WHERE feature_key='creditWallet'");
  await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES('creditWallet',$1,'admin',$2,NOW()+INTERVAL '1 day')",[merchant,admin]);
  const access=require('../services/access/featureRegistry');access.invalidate();await access.getRegistry();
  business=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic Merchant') RETURNING id",[merchant])).id;
  operatorBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic Operator') RETURNING id",[operator])).id;
  partner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[operatorBusiness,admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{rentals}','{}',false,$2,$2)",[partner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'rental_seller',$2,'active',true,NOW(),'{rentals}')",[partner,operatorBusiness]);
  await credit.loadCustomerCredit({customerId:merchant,amountCents:100000,currencyCode:'HTG',idempotencyKey:'deposit-fixture-'+merchant,actorUserId:admin,reason:'Disposable native fixture',referenceType:'test_seed',referenceId:merchant});
  warehouse=(await row("INSERT INTO warehouses(code,name,country) VALUES($1,'Synthetic Hub','HT') RETURNING id",[id()])).id;
  tenant=(await row("INSERT INTO wms_tenants(operator_business_id) VALUES($1) RETURNING id",[operatorBusiness])).id;
  client=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,business])).id;
  site=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,client,warehouse])).id;
  await pool.query('INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges) VALUES($1,$2,true,true)',[site,merchant]);
  await pool.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW())',[site,reviewer]);
  await pool.query("INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true)",[site,operator]);
  resource=id();rate=id();
  await pool.query("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES($1,$2,$3,'pallet',10)",[resource,tenant,warehouse]);
  await pool.query("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve,can_cancel) VALUES($1,$2,$3,$4,$5,true,true,true)",[resource,tenant,client,site,warehouse]);
  await pool.query("INSERT INTO wms_capacity_operator_grants(custody_id,user_id,can_confirm,can_occupy,can_cancel,can_release,can_expire) VALUES($1,$2,true,true,true,true,true)",[site,operator]);
  // Existing approved rate-card premise only. All deposit, restricted
  // rental allocation/transition and canonical money operations are normal.
  const pricing=await row("SELECT id,version FROM pricing_rules WHERE channel='logistics' AND status='active' ORDER BY version DESC LIMIT 1");
  const f=await pool.connect();try{await f.query('BEGIN');await f.query('SET LOCAL session_replication_role=replica');
  await f.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day,created_at) VALUES($1,$2,$3,$4,'HT','HTG',2,current_date-2,current_date+3,0,0,0,0,0,0,now()-interval '3 days')",[rate,site,id(),admin]);
  await f.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,200,3600)",[rate,site,resource,admin]);
  await f.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version,approved_at) VALUES($1,$2,1,$3,$4,$5,$6,1,now()-interval '3 days')",[rate,site,id(),reviewer,pricing?.id||1,pricing?.version||1]);await f.query('COMMIT');
  }catch(e){await f.query('ROLLBACK');throw e;}finally{f.release();}
  let provision=fs.readFileSync(path.join(__dirname,'../staging/wms/hub-operations-runtime-roles.sql'),'utf8');
  for(const role of ['oxsteed_hub_merchant','oxsteed_hub_operator']){const r=await row('SELECT rolcanlogin,rolpassword FROM pg_authid WHERE rolname=$1',[role]);if(r){expect(r).toMatchObject({rolcanlogin:false,rolpassword:null});provision=provision.replace(new RegExp('CREATE ROLE '+role+'[^;]+;'),'');}}
  await pool.query(provision);
  for(const [role,key] of [['oxsteed_hub_merchant','HUB_MERCHANT_DATABASE_URL'],['oxsteed_hub_operator','HUB_OPERATOR_DATABASE_URL']]){
   const password=crypto.randomBytes(32).toString('hex');await pool.query("SET password_encryption='scram-sha-256'; ALTER ROLE "+role+" LOGIN PASSWORD '"+password+"'");roles.push(role);const v=new URL(url);v.username=role;v.password=password;set(key,v.toString());
  }
  const rt=require('../services/hubOperationsRuntime');merchantRuntime=rt.runtime('merchant');operatorRuntime=rt.runtime('operator');
  await svc.configure({userId:reviewer,custodyId:site,resourceId:resource,rateDraftId:rate,depositMinor:'1200',confirmed:true});
 },120000);
 afterAll(async()=>{await merchantRuntime?.close?.();await operatorRuntime?.close?.();for(const role of roles)await pool.query('ALTER ROLE '+role+' NOLOGIN PASSWORD NULL');for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();});
 const actor=userId=>({userId,country:'HT'}),send=(userId,mode,kind,input)=>ops.execute(mode==='merchant'?merchantRuntime:operatorRuntime,actor(userId),site,{requestId:id(),kind,input},mode);
 // The actual operations command contract is exercised below via exact
 // restricted runtime entry point, not owner-privileged status rewrites.
 async function rent(){
  const n=Math.floor(Date.now()/1000)*1000-1000,terms={resourceId:resource,startsAt:new Date(n).toISOString(),endsAt:new Date(n+3600000).toISOString(),units:'1'};
  const q=await ops.availability(merchantRuntime,actor(merchant),site,terms);expect(q.depositMinor).toBe('1200');expect(q.depositRequired).toBe(true);
  await expect(send(merchant,'merchant','rent',{...terms,acceptedMinor:q.priceMinor,rateDraftId:rate})).rejects.toBeDefined();
  const r=await send(merchant,'merchant','rent',{...terms,acceptedMinor:q.priceMinor,rateDraftId:rate,acceptedDepositMinor:q.depositMinor});return r.resultId||r.id||r.resourceId;
 }
 test('reserve exact liability, pause-protected return, independent partial deduction and exact statement',async()=>{
  const rid=await rent();expect(rid).toBeTruthy();
  const accept={userId:merchant,reservationId:rid,acceptedMinor:'1200',currency:'HTG',confirmed:true};
  const before=await wallet(),pay=await payable();
  await tx(finance.fundRental,{reservationId:rid,actorUserId:merchant,acceptedMinor:'200',currency:'HTG'});
  await expect(send(operator,'operator','confirm',{reservationId:rid})).rejects.toMatchObject({code:'23514'});
  await expect(svc.authorize({...accept,userId:other})).rejects.toMatchObject({code:'hub_deposit_scope'});
  await expect(svc.authorize({...accept,acceptedMinor:'1201'})).rejects.toMatchObject({code:'hub_deposit_terms'});
  await Promise.all([svc.authorize(accept),svc.authorize(accept)]);
  expect(await wallet()).toEqual([before[0]-200,before[1]+1200]);expect(await payable()).toBe(pay+200);
  expect(await tx(svc.depositFinancialSummary,{custodyId:site,userId:merchant})).toMatchObject({reservedMinor:'1200',deductedMinor:'0',reconciliationRequired:false});
  const heldStatement=await tx(finance.statement,{custodyId:site,actorUserId:merchant});expect(heldStatement.totals).toMatchObject({depositReservedMinor:'1200',depositDeductedMinor:'0'});expect(heldStatement.blockers).not.toContain('deposit_reconciliation_required');
  const deposit=await row('SELECT * FROM hub_rental_deposits WHERE reservation_id=$1',[rid]);
  await expect(tx(require('../services/oxsteedCreditReservationService').releaseReservation,{reservationId:deposit.credit_reservation_id,reason:'Unauthorized direct release'})).rejects.toMatchObject({code:'23514'});
  // Actual rental fee separate from liability; pay and confirm as operator.
  await send(operator,'operator','confirm',{reservationId:rid});
  await send(operator,'operator','occupy',{reservationId:rid});
  const claim={userId:operator,reservationId:rid,claimMinor:'700',reasonCode:'damage',evidenceSha256:'a'.repeat(64),confirmed:true};
  await expect(svc.claim({...claim,userId:merchant})).rejects.toMatchObject({code:'hub_deposit_scope'});
  await svc.claim(claim);await svc.claim(claim);
  const claimNotices=(await pool.query("SELECT user_id,data,action_url FROM notifications WHERE type='hub_rental_deposit_update' AND data->>'event'='claimed'")).rows;
  expect(claimNotices).toHaveLength(2);expect(claimNotices.map(x=>x.user_id).sort()).toEqual([merchant,operator].sort());
  expect(claimNotices.every(x=>Object.keys(x.data).join(',')==='event'&&x.action_url==='/logistics/warehousing?hubObligations=1')).toBe(true);
  await send(operator,'operator','release',{reservationId:rid});
  await expect(svc.review({userId:reviewer,reservationId:rid,approvedMinor:'400',confirmed:true,evidenceReviewed:true,evidenceSha256:claim.evidenceSha256,customerNoticeVerified:true})).rejects.toMatchObject({code:'hub_deposit_response_window'});
  expect((await svc.listClaims({userId:reviewer})).find(x=>x.reservationId===rid).positiveReviewEligible).toBe(false);
  // Current-country changes must not erase the original payer's
  // protective access. A moved renter may contest an existing deposit,
  // but cannot obtain a new Haitian rental quote/authorization.
  await pool.query("UPDATE users SET country='US' WHERE id=$1",[merchant]);
  expect((await svc.listMine({userId:merchant})).find(x=>x.reservationId===rid)).toMatchObject({state:'claimed',canDispute:true});
  expect(await svc.getReservation({userId:merchant,reservationId:rid})).toMatchObject({state:'claimed',canDispute:true});
  await expect(svc.getReservation({userId:other,reservationId:rid})).rejects.toMatchObject({code:'hub_deposit_scope'});
  await expect(svc.dispute({userId:other,reservationId:rid,confirmed:true})).rejects.toMatchObject({code:'hub_deposit_scope'});
  await expect(svc.getTerms({userId:merchant,custodyId:site,resourceId:resource,rateDraftId:rate})).rejects.toMatchObject({code:'hub_deposit_scope'});
  await expect(svc.authorize(accept)).rejects.toMatchObject({code:'hub_deposit_scope'});
  expect((await svc.dispute({userId:merchant,reservationId:rid,confirmed:true})).state).toBe('disputed');
  await pool.query("UPDATE users SET country='HT' WHERE id=$1",[merchant]);
  expect((await svc.listClaims({userId:reviewer})).find(x=>x.reservationId===rid).positiveReviewEligible).toBe(true);
  await expect(svc.refund({userId:merchant,reservationId:rid,confirmed:true})).rejects.toMatchObject({code:'hub_deposit_state'});
  await expect(svc.review({userId:reviewer,reservationId:rid,approvedMinor:'400',confirmed:true})).rejects.toMatchObject({code:'hub_deposit_evidence'});
  await expect(svc.review({userId:reviewer,reservationId:rid,approvedMinor:'400',confirmed:true,evidenceReviewed:true,evidenceSha256:'b'.repeat(64)})).rejects.toMatchObject({code:'hub_deposit_evidence'});
  await svc.review({userId:reviewer,reservationId:rid,approvedMinor:'400',confirmed:true,evidenceReviewed:true,evidenceSha256:claim.evidenceSha256});
  await expect(svc.settle({userId:reviewer,reservationId:rid,confirmed:true})).rejects.toMatchObject({code:'hub_deposit_independent'});
  // Direct canonical purchase with admin reference but no settling exact
  // approval state must fail the existing extended database actor guard.
  await expect(tx(credit.purchaseWithCreditInTransaction,{customerId:merchant,partnerId:deposit.partner_id,participantId:deposit.participant_id,agreementId:deposit.agreement_id,surface:'rentals',orderType:'rentals',country:'HT',amountCents:1,currencyCode:'HTG',actorUserId:settler,actorType:'admin',idempotencyKey:'hub-deposit-deduction:'+rid,referenceType:'hub_rental_deposit_deduction',referenceId:rid,metadata:{participantId:deposit.participant_id}})).rejects.toMatchObject({code:'23514'});
  const accounts=await row("SELECT r.account_id debit,a.id credit FROM oxsteed_credit_reservations r JOIN oxsteed_credit_accounts a ON a.partner_id=$2 AND a.account_type='partner_payable' AND a.currency_code='HTG' WHERE r.id=$1",[deposit.credit_reservation_id,partner]);
  await expect(pool.query("INSERT INTO oxsteed_credit_transactions(transaction_type,status,debit_account_id,credit_account_id,amount_cents,currency_code,partner_id,agreement_id,idempotency_key,reference_type,reference_id,description,reason,actor_type,actor_user_id,metadata,posted_at) VALUES('purchase','posted',$1,$2,400,'HTG',$3,$4,$5,'hub_rental_deposit_deduction',$6,'Synthetic unauthorized','Synthetic unauthorized','admin',$7,$8,NOW())",[accounts.debit,accounts.credit,deposit.partner_id,deposit.agreement_id,'hub-deposit-deduction:'+rid,rid,settler,JSON.stringify({participantId:deposit.participant_id})])).rejects.toMatchObject({code:'23514'});
  expect(await payable()).toBe(pay+200);
  const settled=await svc.settle({userId:settler,reservationId:rid,confirmed:true});expect(settled.state).toBe('settled');
  expect((await svc.settle({userId:settler,reservationId:rid,confirmed:true})).replayed).toBe(true);
  expect(await wallet()).toEqual([before[0]-600,before[1]]);expect(await payable()).toBe(pay+600);
  expect(await tx(svc.depositFinancialSummary,{custodyId:site,userId:merchant})).toMatchObject({reservedMinor:'0',deductedMinor:'400',reconciliationRequired:false});
  const settledStatement=await tx(finance.statement,{custodyId:site,actorUserId:merchant});expect(settledStatement.totals).toMatchObject({depositReservedMinor:'0',depositDeductedMinor:'400'});expect(settledStatement.blockers).not.toContain('deposit_reconciliation_required');
  await pool.query("INSERT INTO notification_type_opt_outs(user_id,notification_type,channel) VALUES($1,'hub_rental_deposit_update','in_app') ON CONFLICT DO NOTHING",[merchant]);
  const next=await rent();await svc.authorize({...accept,reservationId:next});await send(merchant,'merchant','cancelRental',{reservationId:next});
  const manual=await rent();await svc.authorize({...accept,reservationId:manual});await send(merchant,'merchant','cancelRental',{reservationId:manual});
  await pool.query("UPDATE users SET country='US' WHERE id=$1",[merchant]);
  set('OXSTEED_HUB_OPERATIONS_ENABLED','false');set('OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED','false');
  expect((await svc.listMine({userId:merchant})).find(x=>x.reservationId===next).canRefund).toBe(true);
  expect(await svc.listMine({userId:other})).toEqual([]);
  expect(await svc.getReservation({userId:merchant,reservationId:manual})).toMatchObject({state:'held',canRefund:true});
  await expect(svc.refund({userId:other,reservationId:manual,confirmed:true})).rejects.toMatchObject({code:'hub_deposit_scope'});
  expect((await svc.refund({userId:merchant,reservationId:manual,confirmed:true})).state).toBe('refunded');
  const job=require('../jobs/hubRentalDepositRefunds');expect((await job.runHubRentalDepositRefunds()).refunded).toBe(1);expect((await job.runHubRentalDepositRefunds()).refunded).toBe(0);
  expect(await wallet()).toEqual([before[0]-600,before[1]]);expect(await payable()).toBe(pay+600);
  expect((await svc.refund({userId:merchant,reservationId:next,confirmed:true})).replayed).toBe(true);
  await pool.query("UPDATE users SET country='HT' WHERE id=$1",[merchant]);
  expect((await row("SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND type='hub_rental_deposit_update' AND data->>'event'='refunded'",[merchant])).n).toBe(0);
  expect((await row("SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND type='hub_rental_deposit_update' AND data->>'event'='settled'",[merchant])).n).toBe(1);
 },120000);
 test('positive undisputed review requires exact recorded customer notice opportunity plus independent attestation; muted claim cannot be approved',async()=>{
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED','true');
  const makeClaim=async(muted=false)=>{
   if(muted)await pool.query("INSERT INTO notification_type_opt_outs(user_id,notification_type,channel) VALUES($1,'hub_rental_deposit_update','in_app') ON CONFLICT DO NOTHING",[merchant]);
   else await pool.query("DELETE FROM notification_type_opt_outs WHERE user_id=$1 AND notification_type='hub_rental_deposit_update' AND channel='in_app'",[merchant]);
   const rid=await rent();await svc.authorize({userId:merchant,reservationId:rid,acceptedMinor:'1200',currency:'HTG',confirmed:true});
   await tx(finance.fundRental,{reservationId:rid,actorUserId:merchant,acceptedMinor:'200',currency:'HTG'});
   await send(operator,'operator','confirm',{reservationId:rid});await send(operator,'operator','occupy',{reservationId:rid});
   await svc.claim({userId:operator,reservationId:rid,claimMinor:'500',reasonCode:'damage',evidenceSha256:'c'.repeat(64),confirmed:true});
   await send(operator,'operator','release',{reservationId:rid});
   const deliveryKey='hub-deposit:'+crypto.createHash('sha256').update('claimed:'+rid+':'+merchant).digest('hex');
   const actualNotice=await row('SELECT id FROM notifications WHERE user_id=$1 AND delivery_key=$2',[merchant,deliveryKey]);
   expect(!!actualNotice).toBe(!muted);
   // Time passage fixture ONLY, after actual reserve/claim/physical release
   // entry points. The immutable claim timestamp is moved backwards in
   // an isolated setup txn; all review and financial guards remain active.
   const f=await pool.connect();try{await f.query('BEGIN');await f.query('SET LOCAL session_replication_role=replica');
    await f.query("UPDATE hub_rental_deposits SET claimed_at=NOW()-interval '50 hours' WHERE reservation_id=$1",[rid]);await f.query('COMMIT');
   }catch(e){await f.query('ROLLBACK');throw e;}finally{f.release();}
   if(actualNotice)await pool.query("UPDATE notifications SET is_read=true,created_at=NOW()-interval '50 hours',read_at=NOW()-interval '49 hours' WHERE id=$1 AND user_id=$2",[actualNotice.id,merchant]);
   return rid;
  };
  const visible=await makeClaim(),muted=await makeClaim(true);
  const request=r=>({userId:reviewer,reservationId:r,approvedMinor:'300',evidenceReviewed:true,evidenceSha256:'c'.repeat(64),confirmed:true,customerNoticeVerified:true});
  await expect(svc.review({...request(visible),customerNoticeVerified:false})).rejects.toMatchObject({code:'hub_deposit_response_window'});
  await expect(svc.review(request(muted))).rejects.toMatchObject({code:'hub_deposit_response_window'});
  // Direct exact attempted state edit also cannot rely on an old claim
  // alone: the supplemental database trigger demands scoped notice proof.
  await expect(pool.query("UPDATE hub_rental_deposits SET state='approved',approved_minor=300,reviewed_by=$2,reviewed_at=NOW(),reviewed_evidence_sha256=evidence_sha256 WHERE reservation_id=$1",[muted,reviewer])).rejects.toMatchObject({code:'23514'});
  const claims=await svc.listClaims({userId:reviewer});
  expect(claims.find(x=>x.reservationId===visible)).toMatchObject({positiveReviewEligible:true,customerNoticeReadAt:expect.any(Date)});
  expect(claims.find(x=>x.reservationId===muted)).toMatchObject({positiveReviewEligible:false,customerNoticeReadAt:null});
  const before=await wallet(),p=await payable();
  expect((await svc.review(request(visible))).state).toBe('approved');
  expect((await svc.review(request(visible))).replayed).toBe(true);
  const audit=(await pool.query("SELECT actor_user_id,after_state FROM oxsteed_credit_audit_events WHERE action_type='credit.hub_deposit.independent_review' AND resource_type='hub_rental_deposit' AND resource_id=$1",[visible])).rows;
  expect(audit).toHaveLength(1);expect(audit[0]).toMatchObject({actor_user_id:reviewer,after_state:{approvedMinor:'300',evidenceDigest:'c'.repeat(64),evidenceReviewed:true,customerDisputeRecorded:false,customerNoticeVerified:true}});
  expect(await wallet()).toEqual(before);expect(await payable()).toBe(p);
  expect((await svc.settle({userId:settler,reservationId:visible,confirmed:true})).state).toBe('settled');
  await svc.dispute({userId:merchant,reservationId:muted,confirmed:true});
  expect((await svc.review({...request(muted),approvedMinor:'0',customerNoticeVerified:false})).state).toBe('approved');
  expect((await svc.refund({userId:merchant,reservationId:muted,confirmed:true})).state).toBe('refunded');
  expect(await wallet()).toEqual([before[0]-300,before[1]-2400]);expect(await payable()).toBe(p+300);
 },120000);
});

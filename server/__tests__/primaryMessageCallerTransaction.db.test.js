'use strict';
// Standalone, disposable socket-only PG16. Actual two controllers, shared
// policy, permission SQL, transaction and notification-intent writer.
// HTTP authentication and external fanout/provider transports are not tested.
jest.unmock('../utils/transaction');
// Export/archive is not part of send; refuse accidental invocation.
jest.mock('archiver',()=>jest.fn(()=>{throw Error('archive forbidden in fixture')}));
jest.mock('../utils/storage',()=>({
 getSignedDownloadUrl:jest.fn(async()=> 'https://fixture.invalid/download'),
 normalizeStorageKey:jest.fn(s=>s),
 uploadFile:jest.fn(()=>{throw Error('fixture denies storage writes')}),
 deleteFile:jest.fn(()=>{throw Error('fixture denies storage deletes')}),
}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>undefined)}));
// These unused provider/assistant/booking branches may not even be reached
// by the isolated profile-live / claim fixture. Fail on attempted I/O.
jest.mock('../services/runnerTaskFactory',()=>({}));
jest.mock('../controllers/businessController',()=>({}));
jest.mock('../services/foodWalletService',()=>({}));
jest.mock('../services/foodWalletAuditService',()=>({}));
jest.mock('../services/oxsteedCreditService',()=>({}));
jest.mock('../services/creditSpendAdapter',()=>({}));
jest.mock('../services/creditKioskCheckout',()=>({}));
jest.mock('../services/oxsteedCreditCardService',()=>({}));
jest.mock('../services/restaurantPosPaymentLedgerService',()=>({}));
jest.mock('../practice/stripeClient.js',()=>({getStripeClient:()=>new Proxy({}, {get:()=>{throw Error('payment provider forbidden')}})}));
jest.mock('../utils/directQuote',()=>({}));
jest.mock('../services/restaurantPersona/ownerService',()=>({}));
jest.mock('../services/restaurantPersona/teamService',()=>({}));
jest.mock('../services/restaurantStoreMenuService',()=>({}));
jest.mock('../services/restaurantMerchantHomeService',()=>({}));
jest.mock('../services/restaurantDeliveryPricing',()=>({}));
jest.mock('../services/restaurantOrderTaxService',()=>({}));
jest.mock('../services/restaurantPrepTimeService',()=>({}));
jest.mock('../services/restaurantLocationAccessService',()=>({}));
jest.mock('../services/restaurantStoreBoundary',()=>({}));
jest.mock('../services/scopeModel',()=>({}));
jest.mock('../pricing/pricingRegistry',()=>({}));

jest.mock('../services/promoRedemptionService',()=>({}));
jest.mock('../services/smsNotificationService',()=>({}));
jest.mock('../services/refundNotification',()=>({}));
// Super user-message controller imports unrelated privileged operations.
// No such operations may run in this fixture.
jest.mock('../services/paymentRefundService',()=>({processPaymentRefund:()=>{throw Error('refund forbidden')}}));
jest.mock('../services/adminAccountRequestService',()=>({}));
jest.mock('../services/stepupChallengeService',()=>({issueStepupChallenge:()=>{throw Error('step-up provider forbidden')},verifyStepupChallenge:()=>{throw Error('step-up forbidden')}}));
jest.mock('../services/emailService',()=>({}));
jest.mock('../services/restaurantOrderQuoteService',()=>({}));
jest.mock('../services/restaurantKitchenPrinterService',()=>({}));
jest.mock('../services/restaurantInventoryOrderService',()=>({}));
jest.mock('../services/supportCaseService',()=>({}));
jest.mock('../services/supportNotificationService',()=>({}));
jest.mock('../analytics/promotionAttribution',()=>({}));
jest.mock('../analytics/campaignAnalytics',()=>({}));
jest.mock('../services/localAiChat',()=>({isLocalAiConfigured:jest.fn(()=>{throw Error('AI forbidden')}),fetchLocalAiChat:jest.fn(()=>{throw Error('AI forbidden')})}));
jest.mock('../utils/redis',()=>new Proxy({}, {get:()=>()=>{throw Error('Redis forbidden')}}));
jest.mock('../services/helperContext',()=>({}));
jest.mock('../services/threadMemory',()=>({}));
jest.mock('../services/supportChatThreads',()=>({}));
jest.mock('../services/supportChatFeedback',()=>({}));
jest.mock('../services/supportKnowledge',()=>({}));
jest.mock('../services/supportChatActions',()=>({}));
jest.mock('../services/supportAccountSnapshot',()=>({}));
jest.mock('../services/userFinancialContextService',()=>({}));
jest.mock('../services/bookingDepositService',()=>new Proxy({}, {get:()=>()=>{throw Error('booking payment forbidden')}}));
jest.mock('../services/checkoutPricing',()=>new Proxy({}, {get:()=>()=>{throw Error('booking pricing forbidden')}}));
jest.mock('../routes/savedSearches',()=>({}));
jest.mock('../growth/emit',()=>({emitDomainEvent:jest.fn(()=>{throw Error('growth forbidden')}),serviceEventProps:jest.fn(()=>{throw Error('growth forbidden')})}));
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const {mockQuery,resetMocks}=require('./setup');
const {requireBusinessMessageAccess}=require('../middleware/requireBusinessMessageAccess');
const direct=require('../controllers/messageController'),hub=require('../controllers/businessMessagingController');
const composer=require('../controllers/messageComposerController'),worker=require('../services/scheduledMessageDelivery');
const primary=require('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
const socket=require('../services/socketService');
const realPg=jest.requireActual('pg');
const nativeBin=process.env.PRIMARY_MESSAGE_CALLER_PG_BIN;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [customer,helper,agent,owner,stranger,personal,linked,thread,foreign]=[1,2,3,4,5,6,7,8,9].map(id);
const ddl=`
 CREATE TABLE users(id uuid PRIMARY KEY, first_name text, last_name text, deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,role text, is_active bool DEFAULT true,email text,email_verified bool DEFAULT true,profile_photo_url text,onboarding_completed bool DEFAULT true,timezone text);
 CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active bool,business_name text,currency_code text,is_hidden_by_admin bool DEFAULT false,deleted_at timestamptz);
 CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,is_available_now bool,allow_live_chat bool,is_hidden_by_admin bool DEFAULT false,allow_booking bool DEFAULT true,daily_job_limit int,booking_buffer_minutes int DEFAULT 0,travel_buffer_minutes int DEFAULT 0);
 CREATE TABLE business_members(id int PRIMARY KEY,business_id int,member_id uuid,status text,role text,access_valid_until timestamptz,expires_at timestamptz,accepted_at timestamptz DEFAULT now());
 CREATE TABLE team_roles(id int PRIMARY KEY,code text);
 CREATE TABLE team_permissions(id int PRIMARY KEY,code text);
 CREATE TABLE team_role_permissions(role_id int,permission_id int,allow bool);
 CREATE TABLE membership_permission_overrides(membership_id int,permission_id int,effect text,expires_at timestamptz);
 CREATE TABLE user_blocks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),blocker_id uuid,blocked_id uuid,created_at timestamptz DEFAULT now());
 CREATE TABLE conversations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),customer_id uuid,helper_id uuid,business_id int,job_id uuid,status text,
   archived_at timestamptz,last_message_at timestamptz,updated_at timestamptz,archived_by uuid,created_at timestamptz DEFAULT now());
 CREATE TABLE messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid REFERENCES conversations,
   sender_id uuid REFERENCES users,content text,message_type text DEFAULT 'text',attachments jsonb DEFAULT '[]',metadata jsonb DEFAULT '{}',client_message_id uuid,
   reply_to_message_id uuid,is_read bool DEFAULT false,deleted_at timestamptz,edited_at timestamptz,created_at timestamptz DEFAULT now());
 CREATE UNIQUE INDEX message_request_unique ON messages(conversation_id,client_message_id) WHERE client_message_id IS NOT NULL;
 CREATE TABLE business_conversations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),customer_id uuid,business_id int,conversation_type text,
   status text,legacy_conversation_id uuid,assigned_to_user_id uuid,last_message_at timestamptz,customer_name text,
   customer_email text,customer_phone text,created_by_id uuid,subject text,updated_at timestamptz,created_at timestamptz DEFAULT now());
 CREATE TABLE business_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid REFERENCES business_conversations,
   sender_id uuid,sender_name text,sender_email text,sender_type text,content text,message_type text,client_message_id uuid,
   created_at timestamptz DEFAULT now(),legacy_message_id uuid REFERENCES messages,deleted_at timestamptz);
 CREATE UNIQUE INDEX business_message_request_unique ON business_messages(conversation_id,client_message_id) WHERE client_message_id IS NOT NULL;
 CREATE TABLE business_message_attachments(id serial,message_id uuid REFERENCES business_messages,file_name text,file_url text,
   file_size_bytes bigint,file_type text,created_at timestamptz DEFAULT now());
 CREATE TABLE food_restaurants(id bigint PRIMARY KEY,business_id int REFERENCES businesses,owner_user_id uuid REFERENCES users,display_name text,status text,is_hidden_by_admin bool DEFAULT false);
 CREATE TABLE jobs(id uuid PRIMARY KEY,client_id uuid,assigned_helper_id uuid,status text,scheduled_time timestamptz,deleted_at timestamptz);
 CREATE TABLE bids(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_id uuid,status text,eta_hours numeric);
 CREATE TABLE appointments(id bigint PRIMARY KEY,helper_id uuid,job_id uuid,status text,scheduled_start_time timestamptz,scheduled_end_time timestamptz);
 CREATE TABLE helper_availability(helper_id uuid,day_of_week int,start_time time,end_time time,is_active bool);
 CREATE TABLE availability_blocks(helper_id uuid,start_time timestamptz,end_time timestamptz,type text,title text);
 CREATE TABLE quote_requests(id uuid PRIMARY KEY,assigned_to uuid,scheduled_start_at timestamptz,scheduled_end_at timestamptz,metadata jsonb,status text);
 CREATE TABLE quote_request_crew(quote_request_id uuid,user_id uuid);
 CREATE TABLE access_grants(user_id uuid,capability text,subject_type text,status text,expires_at timestamptz);

 CREATE TABLE notifications(id bigserial PRIMARY KEY);
 CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);
 CREATE TABLE conversation_mutes(user_id uuid,conversation_key text);
 CREATE TABLE msg_notify_conversation_prefs(user_id uuid,conversation_id uuid,level text,email_digest bool);
`;
const migration=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
function response(){return { statusCode:200,body:null,status(code){this.statusCode=code;return this},json(body){this.body=body;return this},set(){return this} };}
async function invoke(which,{user,conv,request,content,body={},perms=['business.view','messages.view_assigned','messages.reply'],businessId=4}){
 const req={user:{id:user,first_name:'Synthetic',last_name:'Actor'},params:{conversationId:conv,businessId:String(businessId)},
   body:{content,clientMessageId:request,...body},get:()=>undefined,headers:{},business:{id:businessId},permissions:new Set(perms)};
 const res=response();let err;
 if(which==='hub'){
  let allowed=false;requireBusinessMessageAccess('reply')(req,res,()=>allowed=true);
  if(!allowed)return res;
 }
 await (which==='hub'?hub:direct).sendMessage(req,res,e=>err=e);
 if(which==='hub')await new Promise(resolve=>setImmediate(resolve));
 return {statusCode:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
}
const runNative=nativeBin?test:test.skip;
// This single scenario intentionally shares domain state and assertions across
// 15 controller families. Hosted PostgreSQL has LLVM JIT whereas the local
// native Homebrew build does not; repeated permission SQL compilation can
// consume seconds per small query. This is correctness, not a query benchmark.
// Bound the disposable server, client and each fixture phase independently.
const FIXTURE_TOTAL_TIMEOUT_MS=360000;
const FIXTURE_PHASE_TIMEOUT_MS=120000;
runNative('real direct, Hub, scheduled, profile, guest claim, Food and shared-cart, agreement share and booking create and quote share and manual POP share/confirm and support followup and away reply and trust action and admin send and super user-message and non-spending payment request and tip callers use restricted stage-on native transactions',async()=>{
 expect(jest.requireActual('../security/primaryMessageContentEncryption').STAGE_PRIMARY_MESSAGES).toBe(false);
 expect(primary.READ_PRIMARY_MESSAGES).toBe(false);
 const canonicalPolicy=require('../services/conversationSendPolicy');
 const strictCohort=require('../security/personalDirectStrictCohort');
 expect(strictCohort.STAGE_PERSONAL_DIRECT_STRICT_COHORT).toBe(false);
 const sourceCanonicalStage=canonicalPolicy.STAGE_CANONICAL_PRIMARY_TEXT;
 expect(sourceCanonicalStage).toBe(true);
 // The preceding broad-stage and exact legacy rollback matrix predates
 // this independent route gate. Exercise its old rollback configuration;
 // restore the actual selected source for the final live-shaped scoped phase.
 canonicalPolicy.STAGE_CANONICAL_PRIMARY_TEXT=false;
 expect(primary.isPrimaryMessageSenderContention(Object.assign(Error('unbranded fixture'),{code:'55P03'}))).toBe(false);
 expect(require('../utils/transaction').withTransaction).toBe(jest.requireActual('../utils/transaction').withTransaction);
 const bin=fs.realpathSync(nativeBin);
 expect(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'})).toMatch(/^postgres \(PostgreSQL\) 16\./);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-primary-callers-')));
 const data=path.join(root,'data'),sock=path.join(root,'s');fs.mkdirSync(sock,{mode:0o700});
 const port=21000+process.pid%20000;
 const clean={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};
 const command=(name,args)=>cp.execFileSync(path.join(bin,name),args,{env:clean,stdio:'pipe',timeout:30000});
 let ownerPool,writerPool,started=false,primarySpy,replaySpy;
 const previousMask=process.env.FEATURE_CONTACT_MASKING;
 const previousScopedKeys=Object.fromEntries(['OXSTEED_KEK','OXSTEED_DEK_KEYRING'].map(k=>[k,process.env[k]]));
 const restoreScopedKeys=()=>{for(const [k,v] of Object.entries(previousScopedKeys)){if(v===undefined)delete process.env[k];else process.env[k]=v;}};
 process.env.FEATURE_CONTACT_MASKING='false';
 const kek='f2'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'callerfixture'}))};
 let keyEnv=env;
 const writes=[],commits=[],transactionsSql=[],transactionParams=[];
 let currentPhase='fixture setup',phaseStarted=performance.now();
 function checkpoint(next){
  const elapsed=Math.round(performance.now()-phaseStarted);
  process.stdout.write('[primary-message native] '+currentPhase+' completed in '+elapsed+'ms\n');
  expect(elapsed).toBeLessThan(FIXTURE_PHASE_TIMEOUT_MS);
  currentPhase=next;phaseStarted=performance.now();
 }
 const writePattern=/^\s*(INSERT INTO (?:business_message_sync_queue|messages|message_content_envelopes|business_messages|message_notification_outbox|food_restaurant_customer_messages|shared_carts|chat_agreements|booking_requests|business_quotes|helper_quotes|chat_quote_shares|business_audit_log|chat_proof_of_payments|msg_notify_away_reply_log|msg_conversation_pauses|msg_conversation_leaves|admin_audit_log|chat_payment_requests)|UPDATE (?:conversations|business_messages|business_conversations|scheduled_messages|guest_profile_chat_inbound|chat_agreements|business_quotes|helper_quotes|chat_proof_of_payments|chat_payment_requests|msg_notify_away_reply_log|msg_conversation_pauses))/i;
 function observeClient(c){
  return {query:async(sql,args)=>{
   transactionsSql.push(sql);transactionParams.push(args);
   const result=await c.query(sql,args);
   if(writePattern.test(sql)){
    const {rows:[proof]}=await c.query('SELECT pg_backend_pid() AS pid,txid_current()::text AS xid,current_user AS role');
    writes.push({sql,...proof});
   }
   if(sql==='COMMIT')commits.push('COMMIT');
   return result;
  },release:()=>c.release()};
 }
 try{
  command('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
  command('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${sock}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=10 -c shared_buffers=16MB -c jit=off -c statement_timeout=20000 -c lock_timeout=10000 -c idle_in_transaction_session_timeout=60000`,'-w','start']);started=true;
  const config={host:sock,port,user:'fixture',database:'postgres',ssl:false,max:4,connectionTimeoutMillis:3000,query_timeout:25000};
  ownerPool=new realPg.Pool(config);
  await ownerPool.query('CREATE DATABASE primary_callers_fixture');
  await ownerPool.end();ownerPool=new realPg.Pool({...config,database:'primary_callers_fixture'});
  const q=(sql,args)=>ownerPool.query(sql,args);
  await q(ddl);
  await q(migration('20270101063000_business_message_sync_queue.sql'));
  await q('ALTER TABLE users ADD COLUMN is_internal_contact_domain boolean DEFAULT false,ADD COLUMN totp_enabled boolean DEFAULT false');
  const initialAudit=migration('001_initial_schema.sql');
  const auditStart=initialAudit.indexOf('CREATE TABLE admin_audit_log (');
  await q(initialAudit.slice(auditStart,initialAudit.indexOf(');',auditStart)+2));
  await q('ALTER TABLE admin_audit_log ADD COLUMN description text, ADD COLUMN ip_address inet,ADD COLUMN user_agent text,ADD COLUMN target_key varchar(160),ADD COLUMN impersonated_by uuid');
  await q(migration('406_admin_audit_hash_chain.sql'));
  await q(migration('854_admin_audit_hash_chain_exclude_admin_id.sql'));
  await q(migration('20261031154100_admin_audit_log_target_bigint.sql'));
  await q(migration('20261227034000_primary_message_content_envelopes.sql'));
  await q(migration('555_message_notification_outbox.sql'));
  await q(migration('20261207142001_msg_slice_c_scheduled_messages.sql'));
  await q(migration('20261231171040_independent_msg_schedule_retry.sql'));
  await q(migration('592_outbox_lease_fencing.sql'));
  await q(migration('20261227041200_message_notification_outbox_envelopes.sql'));
  await q(migration('20261227040400_scheduled_message_content_envelopes.sql'));
  await q(migration('559_guest_profile_chat_schema_repair.sql'));
  await q(migration('20261225000000_guest_profile_chat_attachments.sql'));
  await q(migration('561_guest_chat_access_codes.sql'));
  await q(migration('360_user_visible_case_links.sql').match(/ALTER TABLE guest_profile_chat_inbound[\s\S]*?;/)[0]);
  await q(migration('358_food_restaurant_customer_contact.sql'));
  await q(migration('359_restaurant_messages_chat_link.sql'));
  await q(migration('543_dispute_and_restaurant_message_idempotency.sql').split('ALTER TABLE food_restaurant_customer_messages')[1].replace(/^/,'ALTER TABLE food_restaurant_customer_messages'));
  const cartSql=migration('125_marketplace_products_carts_sharing.sql');
  for(const table of ['marketplace_products','shopping_carts','shopping_cart_items','shared_carts']){
   const start=cartSql.indexOf('CREATE TABLE IF NOT EXISTS '+table+' (');
   const end=cartSql.indexOf(');',start)+2;
   expect(start).toBeGreaterThanOrEqual(0);await q(cartSql.slice(start,end));
  }
  await q(migration('20261222234500_encryption_readback_public_tokens.sql').match(/ALTER TABLE public.shared_carts[\s\S]*?;/)[0]);
  // Exact shared-cart portion; unrelated restaurant training tables are outside this fixture.
  await q(migration('20261231171010_independent_rst_attempt_identity.sql').split('ALTER TABLE restaurant_training_assignments')[0]);
  const agreements=migration('534_chat_pop_agreements_admin.sql');
  await q(agreements.slice(agreements.indexOf('CREATE TABLE IF NOT EXISTS chat_proof_of_payments'),agreements.indexOf('-- ── Agreements')));

  await q(agreements.slice(agreements.indexOf('CREATE TABLE IF NOT EXISTS chat_agreements'),agreements.indexOf('-- Append-only acceptance / response evidence')));
  await q(migration('20261202130100_proof_agreement_business_id_int.sql'));
  await q(migration('545_chat_artifact_idempotency.sql'));
  await q(migration('20261223034500_encryption_booking_chat_contact.sql').match(/ALTER TABLE public.chat_agreements[\s\S]*?;/)[0]);
  await q(migration('176_booking_requests.sql'));
  await q(migration('294_mobile_booking_recurring_counter.sql').split('CREATE TABLE IF NOT EXISTS recurring_booking_subscriptions')[0]);
  await q(migration('179_booking_requests_confirmation.sql'));
  await q(migration('214_business_full_independence.sql').match(/ALTER TABLE booking_requests[\s\S]*?;/)[0]);
  await q(migration('537_chat_booking_requests.sql'));
  await q(migration('546_booking_request_idempotency.sql'));
  await q(migration('806_booking_request_customer_idempotency.sql'));
  await q(migration('20261119090600_pr804_trackd_booking_recipient_site_contact.sql'));
  const businessServices=migration('220_business_services.sql');
  for(const table of ['business_services','business_booking_rules']){
   const start=businessServices.indexOf('CREATE TABLE IF NOT EXISTS '+table+' (');
   await q(businessServices.slice(start,businessServices.indexOf(');',start)+2));
  }
  await q(migration('20261214200149_g4_noshow_subject_business_daily_limit.sql').match(/ALTER TABLE business_booking_rules[\s\S]*?;/)[0]);
  const businessAppointments=migration('221_business_appointments.sql');
  const appointmentStart=businessAppointments.indexOf('CREATE TABLE IF NOT EXISTS business_appointments (');
  await q(businessAppointments.slice(appointmentStart,businessAppointments.indexOf(');',appointmentStart)+2));
  const helperServices=migration('052b_helper_profile_content_tables.sql');
  const helperServiceStart=helperServices.indexOf('CREATE TABLE IF NOT EXISTS helper_services (');
  await q(helperServices.slice(helperServiceStart,helperServices.indexOf(');',helperServiceStart)+2));
  await q(migration('236_business_quotes.sql'));
  await q(migration('287_helper_quotes.sql'));
  await q(migration('533_chat_quotes.sql'));
  await q(migration('547_chat_quote_share_idempotency.sql'));
  await q(migration('20261120033000_helper_quote_negotiations.sql').split('CREATE TABLE IF NOT EXISTS helper_material_templates')[0]);
  const publicTokenSql=migration('20261222234500_encryption_readback_public_tokens.sql');
  for(const name of ['business_quotes','helper_quotes']){
   const start=publicTokenSql.indexOf('ALTER TABLE public.'+name);
   await q(publicTokenSql.slice(start,publicTokenSql.indexOf(';',start)+1));
  }
  await q(migration('20261229125100_business_quote_currency_snapshot.sql'));
  await q(migration('20261123190300_business_operating_policies.sql').split('ALTER TABLE business_expenses')[0]);
  await q(migration('232_business_audit_log.sql'));
  await q(migration('535_chat_oxsteed_credit_payments.sql'));
  await q(migration('536_chat_credit_refunds.sql'));
  await q(migration('831_chat_payment_request_expiry.sql'));
  const requestType=migration('20261207144000_msg_slice_e_checklist_and_tip.sql');
  await q(requestType.slice(requestType.indexOf('ALTER TABLE chat_payment_requests')));
  await q(migration('549_legacy_support_chat_idempotency.sql'));
  const adminGrants=migration('049_admin_search_and_permissions.sql');
  const adminGrantStart=adminGrants.indexOf('CREATE TABLE IF NOT EXISTS admin_permission_grants (');
  await q(adminGrants.slice(adminGrantStart,adminGrants.indexOf(');',adminGrantStart)+2));
  await q(migration('115_super_admin_regions.sql'));
  await q(migration('646_delegation_grants.sql'));
  await q(migration('20261207151100_msg_notify_dnd_away.sql'));
  const blockMig=migration('20261207145000_msg_trust_safety.sql');
  const blockStart=blockMig.indexOf('CREATE TABLE IF NOT EXISTS msg_conversation_blocks (');
  await q(blockMig.slice(blockStart,blockMig.indexOf(');',blockStart)+2));
  for(const name of ['msg_conversation_pauses','msg_conversation_leaves']){
   const start=blockMig.indexOf('CREATE TABLE IF NOT EXISTS '+name+' (');
   await q(blockMig.slice(start,blockMig.indexOf(');',start)+2));
  }






  await q(`CREATE ROLE caller_writer LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION;
    GRANT USAGE ON SCHEMA public TO caller_writer;
    GRANT SELECT,INSERT,DELETE ON business_message_sync_queue TO caller_writer;
    GRANT SELECT ON users,businesses,business_members,team_roles,team_permissions,team_role_permissions,membership_permission_overrides,user_blocks,booking_requests,conversations,messages,message_content_envelopes,business_conversations,business_messages,business_message_attachments,conversation_mutes,msg_notify_conversation_prefs,message_notification_outbox,scheduled_messages,helper_profiles,guest_profile_chat_inbound,guest_profile_chat_messages,food_restaurants,food_restaurant_customer_messages,shopping_carts,shopping_cart_items,shared_carts,chat_agreements,business_services,business_booking_rules,business_appointments,helper_services,helper_availability,availability_blocks,appointments,bids,jobs,quote_requests,quote_request_crew,access_grants,business_quotes,helper_quotes,chat_quote_shares,business_operating_policies,business_audit_log,chat_proof_of_payments,chat_payment_requests,admin_permission_grants,delegation_grants,msg_notify_dnd_schedule,msg_notify_away_settings,msg_notify_away_reply_log,msg_conversation_blocks TO caller_writer;
    GRANT SELECT,INSERT ON msg_conversation_pauses,msg_conversation_leaves,admin_audit_log TO caller_writer;
    GRANT USAGE ON SEQUENCE admin_audit_log_id_seq TO caller_writer;
    GRANT UPDATE(resumed_at,resumed_by) ON msg_conversation_pauses TO caller_writer;
    GRANT UPDATE(id) ON users TO caller_writer;
    GRANT UPDATE(content) ON messages TO caller_writer;
    GRANT INSERT ON messages,message_content_envelopes,business_messages,business_message_attachments,message_notification_outbox,conversations,business_conversations,food_restaurant_customer_messages,shared_carts,chat_agreements,booking_requests,business_quotes,helper_quotes,chat_quote_shares,business_audit_log,chat_proof_of_payments,msg_notify_dnd_schedule,msg_notify_away_settings,msg_notify_away_reply_log TO caller_writer;
    GRANT UPDATE ON conversations,business_conversations,business_messages,scheduled_messages,guest_profile_chat_inbound TO caller_writer;
    GRANT UPDATE(id) ON businesses TO caller_writer;
    GRANT UPDATE(allow_live_chat) ON helper_profiles TO caller_writer;
    GRANT UPDATE(display_name) ON food_restaurants TO caller_writer;
    GRANT UPDATE(name) ON shopping_carts TO caller_writer;
    GRANT UPDATE(quantity) ON shopping_cart_items TO caller_writer;
    GRANT UPDATE(view_count) ON shared_carts TO caller_writer;
    GRANT UPDATE(message_id,updated_at) ON chat_agreements TO caller_writer;
    GRANT UPDATE(id) ON booking_requests,business_services,helper_services,jobs TO caller_writer;
    GRANT UPDATE(id) ON business_members,chat_quote_shares,admin_permission_grants,delegation_grants TO caller_writer;
    GRANT UPDATE ON business_quotes,helper_quotes,msg_notify_dnd_schedule,msg_notify_away_settings TO caller_writer;
    GRANT UPDATE(message_id),DELETE ON msg_notify_away_reply_log TO caller_writer;
    GRANT UPDATE(message_id,updated_at,status,confirmed_by,confirmed_at,reject_reason) ON chat_proof_of_payments TO caller_writer;
    GRANT INSERT,UPDATE(status,paid_pop_id,paid_at,credit_txn_id,message_id,updated_at) ON chat_payment_requests TO caller_writer;
    GRANT USAGE ON SEQUENCE business_message_attachments_id_seq,message_notification_outbox_id_seq,food_restaurant_customer_messages_id_seq,business_quotes_id_seq,business_audit_log_id_seq,msg_notify_away_reply_log_id_seq TO caller_writer;`);
  await q('INSERT INTO users(id,first_name,last_name,role) SELECT x,\'Synthetic\',\'Actor\',\'customer\' FROM unnest($1::uuid[]) x',[[customer,helper,agent,owner,stranger]]);
  await q("INSERT INTO businesses(id,user_id,is_active,business_name) VALUES(4,$1,true,'Synthetic Business')",[owner]);
  await q("INSERT INTO business_members VALUES(1,4,$1,'active','staff',null,null),(2,4,$2,'active','staff',null,null)",[agent,stranger]);
  await q("INSERT INTO team_roles VALUES(1,'staff'); INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.reply'); INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(1,3,true)");
  await q("INSERT INTO conversations(id,customer_id,helper_id,business_id,status) VALUES($1,$2,$3,NULL,'active'),($4,$2,$5,4,'active'),($6,$7,$3,NULL,'active')",[personal,customer,helper,linked,owner,foreign,stranger]);
  await q("INSERT INTO business_conversations(id,customer_id,business_id,conversation_type,status,legacy_conversation_id,assigned_to_user_id) VALUES($1,$2,4,'customer','active',$3,$4)",[thread,customer,linked,agent]);
  writerPool=new realPg.Pool({...config,user:'caller_writer',database:'primary_callers_fixture'});
  const {rows:[identity]}=await writerPool.query("SELECT current_user AS role,session_user AS login,current_database() AS db,inet_server_addr() IS NULL AS socket_only,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user");
  expect(identity).toEqual({role:'caller_writer',login:'caller_writer',db:'primary_callers_fixture',socket_only:true,rolsuper:false,rolbypassrls:false});
  for(const pool of [ownerPool,writerPool]){
   const {rows:[settings]}=await pool.query(`SELECT current_setting('jit') AS jit,current_setting('statement_timeout') AS statement,
    current_setting('lock_timeout') AS lock,current_setting('idle_in_transaction_session_timeout') AS idle`);
   expect(settings).toEqual({jit:'off',statement:'20s',lock:'10s',idle:'1min'});
  }
  checkpoint('direct and linked Hub');

  resetMocks();mockQuery.mockImplementation((sql,args)=>writerPool.query(sql,args));
  require('pg').Pool.mockConnect.mockImplementation(async()=>observeClient(await writerPool.connect()));
  // External notification transports already mocked. Away reply is a separate
  // postcommit writer cohort, not part of either transaction certified here.
  // No away prefs table means it must fail harmlessly; do not claim its proof.
  const actualInsert=primary.insertMessage;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,transactional,values)=>{
   expect(spec).toBe('messageFull');expect(transactional).toBe(true);
   return actualInsert(client,spec,transactional,values,{stage:true,env:keyEnv});
  });
  const count=async()=> {
   const {rows:[r]}=await q(`SELECT (SELECT count(*)::int FROM messages) AS messages,
     (SELECT count(*)::int FROM message_content_envelopes) AS envelopes,
     (SELECT count(*)::int FROM business_messages) AS hub,
     (SELECT count(*)::int FROM message_notification_outbox) AS intents`);
   return r;
  };
  const sendDirect=(request,content,extra={})=>invoke('direct',{user:customer,conv:personal,request,content,...extra});
  const sendHub=(request,content,extra={})=>invoke('hub',{user:agent,conv:thread,request,content,...extra});
  async function verifyNew(send,request,body,expectedConv,expectedSender,expectedRecipient,hubExpected){
   const at=writes.length,prevCommits=commits.length;
   const result=await send(request,body);expect(result.statusCode).toBe(201);
   const observed=writes.slice(at);
   expect(observed.some(r=>/INSERT INTO messages/i.test(r.sql))).toBe(true);
   expect(observed.some(r=>/INSERT INTO message_content_envelopes/i.test(r.sql))).toBe(true);
   expect(observed.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(true);
   expect(observed.every(r=>r.role==='caller_writer')).toBe(true);
   expect(new Set(observed.map(r=>r.pid+':'+r.xid)).size).toBe(1);
   expect(commits.length-prevCommits).toBe(1);
   const {rows:[row]}=await q(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.client_message_id=$1`,[request]);
   expect(row).toMatchObject({conversation_id:expectedConv,sender_id:expectedSender,content:body,encryption_version:2});
   expect(primary.decrypt(row,env)).toBe(body);expect(row.content_encrypted).not.toContain(body);
   expect(()=>primary.decrypt({...row,sender_id:stranger},env)).toThrow();
   const {rows:intents}=await q('SELECT recipient_id,conversation_id,payload FROM message_notification_outbox WHERE message_id=$1',[row.id]);
   expect(intents).toEqual([{recipient_id:expectedRecipient,conversation_id:expectedConv,payload:expect.objectContaining({body,conversationId:expectedConv,messageId:row.id})}]);
   if(hubExpected){
    const {rows:[copy]}=await q('SELECT conversation_id,sender_id,content,legacy_message_id FROM business_messages WHERE client_message_id=$1',[request]);
    expect(copy).toEqual({conversation_id:thread,sender_id:agent,content:body,legacy_message_id:row.id});
   }
   expect(result.body).not.toHaveProperty('content_encrypted');
   const before=await count(),socketCount=socket.broadcastToUser.mock.calls.length;
   expect((await send(request,body)).statusCode).toBe(200);
   expect((await send(request,'Changed body')).statusCode).toBe(409);
   expect(await count()).toEqual(before);expect(socket.broadcastToUser.mock.calls.length).toBe(socketCount);
  }
  await verifyNew(sendDirect,id(21),'Direct synthetic message',personal,customer,helper,false);
  await verifyNew(sendHub,id(22),'Business synthetic reply',linked,agent,customer,true);
  const baseline=await count();
  expect(baseline).toEqual({messages:2,envelopes:2,hub:1,intents:2});
  const stableParents=async()=> (await q(`SELECT 'direct' AS kind,id,last_message_at FROM conversations
     UNION ALL SELECT 'hub',id,last_message_at FROM business_conversations ORDER BY kind,id`)).rows;
  const parentsBefore=await stableParents();
  const fanout=socket.broadcastToUser.mock.calls.length;
  expect((await sendDirect(id(23),'Foreign subject',{user:stranger})).statusCode).toBe(403);
  expect((await sendDirect(id(21),'Direct synthetic message',{user:helper})).statusCode).toBe(409);
  expect((await sendHub(id(34),'No reply permission',{perms:['business.view','messages.view_assigned']})).statusCode).toBe(403);
  expect((await sendDirect(id(35),'Offline wrong sender',{body:{expectedSenderId:stranger}})).statusCode).toBe(409);
  expect((await sendDirect(id(24),'Foreign reply',{body:{replyToMessageId:(await q('SELECT id FROM messages WHERE conversation_id=$1',[linked])).rows[0].id}})).statusCode).toBe(400);
  expect((await sendHub(id(25),'Unassigned subject',{user:stranger})).statusCode).toBe(404);
  expect((await sendHub(id(26),'Wrong linked subject',{businessId:5})).statusCode).toBe(404);
  await q("UPDATE business_conversations SET customer_id=$1 WHERE id=$2",[stranger,thread]);
  expect((await sendHub(id(27),'Mismatched link')).statusCode).toBe(409);
  await q("UPDATE business_conversations SET customer_id=$1 WHERE id=$2",[customer,thread]);
  // Actual sidecar insert failure after original (and Hub copy) must rollback.
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_deny CHECK (false) NOT VALID');
  for(const [send,key] of [[sendDirect,id(28)],[sendHub,id(29)]])expect((await send(key,'Sidecar insert denial')).statusCode).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_deny');
  // A failed original INSERT and a failed durable outbox after a valid
  // sidecar must each roll back every caller-owned write.
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_original_deny CHECK (false) NOT VALID');
  for(const [send,key] of [[sendDirect,id(36)],[sendHub,id(37)]])expect((await send(key,'Original insert denial')).statusCode).toBe(500);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_original_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_outbox_deny CHECK (false) NOT VALID');
  for(const [send,key] of [[sendDirect,id(38)],[sendHub,id(39)]])expect((await send(key,'Outbox insert denial')).statusCode).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_outbox_deny');
  // Invalid synthetic key after original row insertion, same transaction rollback.
  keyEnv={};
  for(const [send,key] of [[sendDirect,id(30)],[sendHub,id(31)]])expect((await send(key,'Invalid key denial')).statusCode).toBe(503);
  keyEnv=env;
  // Actual concurrent non-key lifecycle update conflicts with sender SHARE NOWAIT.
  for(const [send,key,user] of [[sendDirect,id(32),customer],[sendHub,id(33),agent]]){
   const competitor=await ownerPool.connect();
   try{
    await competitor.query('BEGIN');
    await competitor.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[user]);
    const denied=await send(key,'Lifecycle lock denial');
    if(send===sendDirect){
     expect(denied.statusCode).toBe(500);expect(denied.code).toBe('55P03'); // unchanged raw error; HTTP middleware maps to 503
    }else{
     expect(denied.statusCode).toBe(503);expect(denied.code).toBe('primary_message_sender_busy');
    }
   }finally{await competitor.query('ROLLBACK');competitor.release();}
  }
  expect(await count()).toEqual(baseline);
  expect(await stableParents()).toEqual(parentsBefore);
  expect(socket.broadcastToUser.mock.calls.length).toBe(fanout);
  expect(primarySpy.mock.calls.length).toBe(15);
  // Explicit source-OFF legacy rollback fixture: no structural fence is
  // installed here. The old writer still commits legacy content and intent,
  // without silently claiming new ciphertext coverage.
  primarySpy.mockRestore();primarySpy=null;
  expect((await sendDirect(id(40),'Legacy direct rollback fixture')).statusCode).toBe(201);
  expect((await sendHub(id(41),'Legacy hub rollback fixture')).statusCode).toBe(201);
  // Existing non-sender row-lock failure remains generic in OFF mode.
  // Force an immediate SQLSTATE 55P03 on the ordinary legacy row insert;
  // it must not be mistaken for the new sender lifecycle lock.
  await q(`CREATE FUNCTION fixture_unrelated_busy() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    RAISE EXCEPTION 'fixture unrelated lock' USING ERRCODE='55P03'; END$$;
    CREATE TRIGGER fixture_unrelated_busy BEFORE INSERT ON business_messages FOR EACH ROW EXECUTE FUNCTION fixture_unrelated_busy()`);
  const offBusy=await sendHub(id(42),'Legacy unrelated lock fixture');
  expect(offBusy.statusCode).toBe(500);expect(offBusy.code).not.toBe('primary_message_sender_busy');
  expect(await count()).toEqual({messages:4,envelopes:2,hub:2,intents:4});
  const {rows:legacy}=await q(`SELECT m.client_message_id,e.message_id FROM messages m
    LEFT JOIN message_content_envelopes e ON e.message_id=m.id
    WHERE m.client_message_id=ANY($1::uuid[]) ORDER BY m.client_message_id`,[[id(40),id(41)]]);
  expect(legacy).toEqual([{client_message_id:id(40),message_id:null},{client_message_id:id(41),message_id:null}]);
  checkpoint('scheduled composer and delivery');
  // Scheduled delivery: run the actual worker and actual scoped composer
  // due/cancel endpoints with the separate primary-stage fixture opt-in.
  // The schedule family and all strict read gates remain source OFF.
  await q('DROP TRIGGER fixture_unrelated_busy ON business_messages');
  await q('UPDATE conversations SET helper_id=$1 WHERE id=$2',[agent,linked]);
  const originalInsert=primary.insertMessage,originalVerify=primary.verifyExistingPrimaryReplayShadow;
  primary.STAGE_PRIMARY_MESSAGES=true; // explicit in-process synthetic gate
  let scheduleKeyEnv=env;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('scheduledFull');expect(t).toBe(true);
   return originalInsert(client,spec,t,values,{stage:true,env:scheduleKeyEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>originalVerify(client,row,env));
  const fixturePool=require('../db');
  async function schedule(n,request,body,conversation=personal,sender=customer,offset='2 minutes'){
   await q('INSERT INTO scheduled_messages(id,conversation_id,sender_id,content,scheduled_for,client_message_id) VALUES($1,$2,$3,$4,NOW()-$5::interval,$6)',
    [id(n),conversation,sender,body,offset,id(request)]);
   return id(n);
  }
  async function compose(method,conversation,user,scheduledId){
   const res=response();let error;
   await composer[method]({params:{conversationId:conversation,scheduledId},user:{id:user}},res,e=>error=e);
   return {status:error?.statusCode||error?.status||(error?500:res.statusCode),body:res.body};
  }
  const status=async sid=>(await q('SELECT status,sent_message_id,failure_reason FROM scheduled_messages WHERE id=$1',[sid])).rows[0];
  const advanceRetry=async (sid,attempt)=>{
   const {rows:[retry]}=await q('SELECT status,attempt_count,next_attempt_at>NOW() AS delayed FROM scheduled_messages WHERE id=$1',[sid]);
   expect(retry).toEqual({status:'pending',attempt_count:attempt,delayed:true});
   expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:0});
   // Age only this disposable fixture's exact retry time instead of waiting
   // real minutes. Worker still owns attempt_count and scheduling policy.
   expect((await q("UPDATE scheduled_messages SET next_attempt_at=NOW()-interval '1 second' WHERE id=$1 AND status='pending' AND attempt_count=$2 AND next_attempt_at>NOW() RETURNING id",[sid,attempt])).rows).toEqual([{id:sid}]);
  };
  const scheduledBody=async request=>(await q(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m
     LEFT JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.client_message_id=$1`,[id(request)])).rows;
  const checkDelivery=async(sid,request,body,conversation,sender,recipient)=>{
   const state=await status(sid);expect(state.status).toBe('sent');
   const rows=await scheduledBody(request);expect(rows).toHaveLength(1);
   const row=rows[0];expect(row.id).toBe(state.sent_message_id);
   expect(row).toMatchObject({content:body,conversation_id:conversation,sender_id:sender,encryption_version:2});
   expect(primary.decrypt(row,env)).toBe(body);
   const {rows:intents}=await q('SELECT recipient_id,conversation_id,payload FROM message_notification_outbox WHERE message_id=$1',[row.id]);
   expect(intents).toEqual([{recipient_id:recipient,conversation_id:conversation,payload:expect.objectContaining({body,conversationId:conversation,messageId:row.id})}]);
   return row;
  };
  const dueDirect=await schedule(51,61,'Scheduled direct synthetic');
  const dueHub=await schedule(52,62,'Scheduled linked synthetic',linked,agent);
  const cancelled=await schedule(53,63,'Cancelled scheduled fixture');
  const future=await schedule(54,64,'Not due fixture',personal,customer,'-1 day');
  expect((await compose('cancelScheduled',personal,helper,cancelled)).status).toBe(404);
  expect((await compose('cancelScheduled',personal,customer,cancelled)).status).toBe(200);
  expect((await status(cancelled)).status).toBe('cancelled');
  // Unauthorized actual due route must not run another person's scheduler.
  expect((await compose('deliverDue',personal,stranger)).status).toBe(403);
  const writeAt=writes.length,commitAt=commits.length;
  const directDue=await compose('deliverDue',personal,customer);
  expect(directDue).toEqual({status:200,body:{delivered:1,failed:0}});
  const written=writes.slice(writeAt);
  for(const pattern of [/INSERT INTO messages/i,/INSERT INTO message_content_envelopes/i,/UPDATE scheduled_messages/i,/INSERT INTO message_notification_outbox/i])
   expect(written.some(r=>pattern.test(r.sql))).toBe(true);
  expect(new Set(written.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  expect(commits.length-commitAt).toBe(1);
  await checkDelivery(dueDirect,61,'Scheduled direct synthetic',personal,customer,helper);
  expect((await status(dueHub)).status).toBe('pending');
  expect((await status(future)).status).toBe('pending');
  expect(await scheduledBody(63)).toHaveLength(0);

  // Tenant/recipient canonical alias must be exact in the real due path.
  await q('UPDATE business_conversations SET customer_id=$1 WHERE id=$2',[stranger,thread]);
  expect((await compose('deliverDue',thread,agent)).status).toBe(403);
  expect((await status(dueHub)).status).toBe('pending');
  await q('UPDATE business_conversations SET customer_id=$1 WHERE id=$2',[customer,thread]);
  expect((await compose('deliverDue',thread,stranger)).status).toBe(403);
  const hAt=writes.length,hCommit=commits.length;
  expect(await compose('deliverDue',thread,agent)).toEqual({status:200,body:{delivered:1,failed:0}});
  const hubScheduleWrites=writes.slice(hAt);
  expect(hubScheduleWrites.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(true);
  expect(new Set(hubScheduleWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  expect(commits.length-hCommit).toBe(1);
  const linkedMessage=await checkDelivery(dueHub,62,'Scheduled linked synthetic',linked,agent,customer);
  // Current external workflow intentionally creates exact linked Hub mirror
  // inside the same caller transaction as original, ciphertext and intent.
  expect((await q('SELECT conversation_id,sender_id,content,legacy_message_id,client_message_id FROM business_messages WHERE legacy_message_id=$1',[linkedMessage.id])).rows)
   .toEqual([{conversation_id:thread,sender_id:agent,content:'Scheduled linked synthetic',legacy_message_id:linkedMessage.id,client_message_id:id(62)}]);
  expect(hubScheduleWrites.some(r=>/INSERT INTO business_messages/i.test(r.sql))).toBe(true);
  expect((await compose('cancelScheduled',thread,agent,dueHub)).status).toBe(404);

  // Real sweep with two rows, one exact intent CHECK failure: savepoint
  // isolates its original/envelope/sent/timestamp changes; good row commits.
  const badOutbox=await schedule(55,65,'Scheduled outbox refusal',personal,customer,'4 minutes');
  const goodPeer=await schedule(56,66,'Scheduled good peer',personal,customer,'3 minutes');
  await q("ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_sched_outbox CHECK ((payload->>'body') <> 'Scheduled outbox refusal') NOT VALID");
  let deliveriesBefore=socket.broadcastToUser.mock.calls.length;
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:1});
  expect((await status(badOutbox)).status).toBe('pending');
  expect(await scheduledBody(65)).toHaveLength(0);
  await checkDelivery(goodPeer,66,'Scheduled good peer',personal,customer,helper);
  expect(socket.broadcastToUser.mock.calls.length-deliveriesBefore).toBe(1);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_sched_outbox');
  await advanceRetry(badOutbox,1);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  const recovered=await checkDelivery(badOutbox,65,'Scheduled outbox refusal',personal,customer,helper);

  // Verified replay may repair sent state, never second socket or intent.
  // Ordinary sweep after sent also leaves all side effects untouched.
  const beforeReplay=await count();deliveriesBefore=socket.broadcastToUser.mock.calls.length;
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:0});
  await q("UPDATE scheduled_messages SET status='pending',sent_message_id=NULL WHERE id=$1",[badOutbox]);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  expect((await status(badOutbox)).sent_message_id).toBe(recovered.id);
  expect(await count()).toEqual(beforeReplay);
  expect(socket.broadcastToUser.mock.calls.length).toBe(deliveriesBefore);

  // Wrong AAD/ciphertext or a missing historical envelope cannot be adopted.
  await q("UPDATE scheduled_messages SET status='pending',sent_message_id=NULL WHERE id=$1",[badOutbox]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[recovered.id,linkedMessage.content_encrypted]);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:1});
  expect((await status(badOutbox)).status).toBe('pending');
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[recovered.id,recovered.content_encrypted]);
  await advanceRetry(badOutbox,2);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  expect(await count()).toEqual(beforeReplay);expect(socket.broadcastToUser.mock.calls.length).toBe(deliveriesBefore);
  // Exact legacy original exists, but no sidecar: never fabricate coverage.
  const legacyReplay=await schedule(57,40,'Legacy direct rollback fixture');
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:1});
  expect((await status(legacyReplay)).status).toBe('pending');
  expect((await compose('cancelScheduled',personal,customer,legacyReplay)).status).toBe(200);
  expect(await count()).toEqual(beforeReplay);
  const conflict=await schedule(73,21,'Conflicting historical body');
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:1});
  expect(await status(conflict)).toMatchObject({status:'failed',failure_reason:'scheduled_message_replay_conflict'});
  expect((await compose('cancelScheduled',personal,customer,conflict)).status).toBe(200);
  expect(await count()).toEqual(beforeReplay);
  // Competing scheduler/canceller claim lock is not double-delivered.
  const claimed=await schedule(74,75,'Locked claim fixture');
  const claimer=await ownerPool.connect();
  try{
   await claimer.query('BEGIN');
   await claimer.query('SELECT id FROM scheduled_messages WHERE id=$1 FOR UPDATE',[claimed]);
   expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:0});
  }finally{await claimer.query('ROLLBACK');claimer.release();}
  expect((await compose('cancelScheduled',personal,customer,claimed)).status).toBe(200);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:0});
  expect(await scheduledBody(75)).toHaveLength(0);
  expect(await count()).toEqual(beforeReplay);

  // Synthetic key failure and non-key concurrent sender erasure: pending
  // retry remains fully atomic and eventually delivers exactly once.
  const badKey=await schedule(58,68,'Scheduled bad key');
  scheduleKeyEnv={};
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:1});
  expect((await status(badKey)).status).toBe('pending');expect(await scheduledBody(68)).toHaveLength(0);
  scheduleKeyEnv=env;
  await advanceRetry(badKey,1);
  const competitor=await ownerPool.connect();
  try{
   await competitor.query('BEGIN');
   await competitor.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
   expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:1});
   expect(await scheduledBody(68)).toHaveLength(0);
  }finally{await competitor.query('ROLLBACK');competitor.release();}
  expect(socket.broadcastToUser.mock.calls.length).toBe(deliveriesBefore);
  await advanceRetry(badKey,2);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  await checkDelivery(badKey,68,'Scheduled bad key',personal,customer,helper);

  // Changed sender / denied tenant scope never deliver to arbitrary account.
  const invalid=await schedule(59,69,'Foreign scheduled actor',personal,stranger);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:0,failed:1});
  expect(await status(invalid)).toMatchObject({status:'failed',failure_reason:'sender_no_longer_participant'});
  expect(await scheduledBody(69)).toHaveLength(0);
  // An old receipt may already have been delivered and purged. Even
  // with a verified original, do not create another notification intent.
  await q('DELETE FROM message_notification_outbox WHERE message_id=$1',[recovered.id]);
  const priorNoIntent=await count();
  deliveriesBefore=socket.broadcastToUser.mock.calls.length;
  await q("UPDATE scheduled_messages SET status='pending',sent_message_id=NULL WHERE id=$1",[badOutbox]);
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  expect((await status(badOutbox)).sent_message_id).toBe(recovered.id);
  expect(await count()).toEqual(priorNoIntent);
  expect(socket.broadcastToUser.mock.calls.length).toBe(deliveriesBefore);

  // Actual subject triggers suppress the now-durable intent when a
  // separate committed lifecycle mutation lands before socket fanout.
  const postErase=await schedule(76,77,'Before postcommit subject erasure',personal,customer);
  let injectErasure=true;
  mockQuery.mockImplementation(async(sql,args)=>{
   if(injectErasure&&sql.startsWith('SELECT id FROM users WHERE id=$1 AND is_active=TRUE')){
    injectErasure=false;
    await q('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[customer]);
   }
   return writerPool.query(sql,args);
  });
  deliveriesBefore=socket.broadcastToUser.mock.calls.length;
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  expect(injectErasure).toBe(false);
  expect((await status(postErase)).status).toBe('sent');
  const {rows:[erasedIntent]}=await q(`SELECT o.status,o.payload,o.lease_token FROM message_notification_outbox o JOIN messages m ON m.id=o.message_id WHERE m.client_message_id=$1`,[id(77)]);
  expect(erasedIntent).toMatchObject({status:'sent',lease_token:null});
  expect(erasedIntent.payload).not.toHaveProperty('body');expect(erasedIntent.payload).not.toHaveProperty('senderName');
  expect(socket.broadcastToUser.mock.calls.length).toBe(deliveriesBefore);
  expect((await q('SELECT content FROM scheduled_messages WHERE id=$1',[postErase])).rows[0].content).toBe('[erased]');
  // Reset only the disposable synthetic actor for the legacy compatibility
  // run; full primary source erasure is a separate existing owner fixture.
  await q('UPDATE users SET pseudonymized_at=NULL,deleted_at=NULL WHERE id=$1',[customer]);
  mockQuery.mockImplementation((sql,args)=>writerPool.query(sql,args));

  // Preserve exact old stage-OFF behavior: legacy scheduler still writes
  // the source and sends an intent best-effort after commit. Demonstrate
  // legacy missing-intent hazard explicitly, not a claim of its repair.
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  const legacySchedule=await schedule(60,70,'Legacy scheduled outbox failure');
  await q("ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_legacy_failure CHECK ((payload->>'body') <> 'Legacy scheduled outbox failure') NOT VALID");
  expect(await worker.deliverDueScheduledMessages(fixturePool,{conversationId:personal})).toEqual({delivered:1,failed:0});
  const legacyRows=await scheduledBody(70);expect(legacyRows).toHaveLength(1);
  expect(legacyRows[0].content_encrypted).toBeNull();
  expect((await status(legacySchedule)).status).toBe('sent');
  expect((await q('SELECT id FROM message_notification_outbox WHERE message_id=$1',[legacyRows[0].id])).rows).toHaveLength(0);
  checkpoint('authenticated profile and guest claim');
  // Authenticated live profile send is the guestKeyedFull PRIMARY caller;
  // unverified/verified anonymous guest traffic uses a different family.
  // Claim copies historical guest/helper rows only into the exact authenticated
  // account's canonical thread. Neither AI nor provider branch is reachable.
  const chat=require('../controllers/chatController');
  await q("UPDATE conversations SET status='active' WHERE status IS NULL");
  await q("ALTER TABLE conversations ALTER COLUMN status SET DEFAULT 'active'");
  await q("UPDATE users SET email=CASE WHEN id=$1 THEN 'customer@example.invalid' ELSE id::text||'@example.invalid' END,email_verified=TRUE",[customer]);
  await q("INSERT INTO helper_profiles(user_id,is_available_now,allow_live_chat) VALUES($1,true,true),($2,true,true),($3,true,true)",[helper,owner,stranger]);
  socket.isOnline.mockReturnValue(true);
  const claimInsert=primary.insertMessage,claimVerify=primary.verifyExistingPrimaryReplayShadow;
  primary.STAGE_PRIMARY_MESSAGES=true;
  let profileKeyEnv=env,claimFailAt=0,claimInserts=0;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(['guestKeyedFull','claimedFullId','messageFull']).toContain(spec);expect(t).toBe(true);
   const supplied=spec==='claimedFullId'&&claimFailAt&&++claimInserts===claimFailAt?{}:profileKeyEnv;
   return claimInsert(client,spec,t,values,{stage:true,env:supplied});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>claimVerify(client,row,env));
  async function profile(request,target,content,businessId=null,user=customer){
   const res=response();let err;
   await chat.profileChatMessage({user:{id:user,email:'stale-fixture@example.invalid'},body:{helperId:target,businessId,
     destination:'helper',messages:[{role:'user',content}],clientMessageId:id(request)},get:()=>undefined,headers:{}},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  async function claim(user=customer){
   const res=response();let err;
   await chat.claimGuestProfileChatSessions({user:{id:user,email:'stale-fixture@example.invalid'},body:{}},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  async function checkProfile(request,scope,body,sender,recipient){
   const rows=await scheduledBody(request);expect(rows).toHaveLength(1);
   const row=rows[0];expect(row).toMatchObject({conversation_id:scope,sender_id:sender,content:body,encryption_version:2});
   expect(primary.decrypt(row,env)).toBe(body);
   const {rows:intents}=await q('SELECT recipient_id,conversation_id,payload FROM message_notification_outbox WHERE message_id=$1',[row.id]);
   expect(intents).toEqual([{recipient_id:recipient,conversation_id:scope,payload:expect.objectContaining({body,conversationId:scope,messageId:row.id})}]);
   return row;
  }
  const profileAt=writes.length;
  const p=await profile(81,helper,'Profile & message');
  expect(p.status).toBe(201);expect(p.body.conversationId).toBe(personal);expect(p.body.message.content).toBe('Profile &amp; message');
  const profileWrites=writes.slice(profileAt);
  expect(profileWrites.some(r=>/INSERT INTO message_content_envelopes/i.test(r.sql))).toBe(true);
  expect(profileWrites.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(true);
  expect(new Set(profileWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  const profileDirect=await checkProfile(81,personal,'Profile &amp; message',customer,helper);
  // Business parameter is authoritative; given unrelated helperId must
  // resolve the business owner and the exact canonical business scope.
  const rosterAt=socket.broadcastToUser.mock.calls.length,businessProfileAt=writes.length;
  const pb=await profile(82,stranger,'Profile business message',4);
  expect(pb.status).toBe(201);
  const profileBusinessId=pb.body.conversationId;
  expect(profileBusinessId).not.toBe(linked); // canonical helper was changed for scheduled fixture
  const {rows:[parent]}=await q('SELECT customer_id,helper_id,business_id FROM conversations WHERE id=$1',[profileBusinessId]);
  expect(parent).toEqual({customer_id:customer,helper_id:owner,business_id:4});
  const profileBusiness=await checkProfile(82,profileBusinessId,'Profile business message',customer,owner);
  const intentAndPrimary=writes.slice(businessProfileAt).filter(r=>/INSERT INTO (messages|message_content_envelopes|message_notification_outbox|business_message_sync_queue)\b/i.test(r.sql));
  expect(intentAndPrimary.some(r=>/INSERT INTO business_message_sync_queue/i.test(r.sql))).toBe(true);
  expect(new Set(intentAndPrimary.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  expect((await q('SELECT count(*)::int n FROM business_message_sync_queue WHERE primary_message_id=$1',[profileBusiness.id])).rows[0].n).toBe(0);
  const profileTargets=socket.broadcastToUser.mock.calls.slice(rosterAt).filter(([,event])=>event==='profile_chat:new_message').map(([target])=>target);
  expect(profileTargets).toEqual([owner]); // active but unassigned staff do not receive primary body
  expect((await q(`SELECT b.content,b.legacy_message_id,c.business_id,c.customer_id,c.legacy_conversation_id FROM business_messages b JOIN business_conversations c ON c.id=b.conversation_id WHERE b.legacy_message_id=$1`,[profileBusiness.id])).rows)
   .toEqual([{content:'Profile business message',legacy_message_id:profileBusiness.id,business_id:4,customer_id:customer,legacy_conversation_id:profileBusinessId}]);
  expect(pb.body.message).not.toHaveProperty('content_encrypted');
  let profileBaseline=await count(),profileFanout=socket.broadcastToUser.mock.calls.length;
  expect((await profile(82,helper,'Profile business message',4)).status).toBe(200);
  expect((await profile(82,helper,'Modified replay',4)).status).toBe(409);
  expect(await count()).toEqual(profileBaseline);expect(socket.broadcastToUser.mock.calls.length).toBe(profileFanout);
  // Same key/body but existing primary sender differs: never adopt or fanout.
  expect((await invoke('direct',{user:helper,conv:personal,request:id(83),content:'Foreign original'})).statusCode).toBe(201);
  profileBaseline=await count();profileFanout=socket.broadcastToUser.mock.calls.length;
  expect((await profile(83,helper,'Foreign original')).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[profileDirect.id,profileBusiness.content_encrypted]);
  expect((await profile(81,helper,'Profile & message')).status).toBe(503);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[profileDirect.id,profileDirect.content_encrypted]);
  expect((await profile(81,helper,'Profile & message')).status).toBe(200);
  await q("UPDATE conversations SET status='archived' WHERE id=$1",[personal]);
  expect((await profile(84,helper,'Closed thread')).status).toBe(409);
  await q("UPDATE conversations SET status='active' WHERE id=$1",[personal]);
  // Owner changes after profile lookup but before locked transaction scope.
  let raceOwner=true;
  mockQuery.mockImplementation(async(sql,args)=>{
   const result=await writerPool.query(sql,args);
   if(raceOwner&&sql.includes('SELECT user_id FROM businesses')){
    raceOwner=false;await q('UPDATE businesses SET user_id=$1 WHERE id=4',[stranger]);
   }
   return result;
  });
  expect((await profile(85,helper,'Stale owner',4)).status).toBe(409);
  expect(raceOwner).toBe(false);
  await q('UPDATE businesses SET user_id=$1 WHERE id=4',[owner]);
  let raceProfile=true;
  mockQuery.mockImplementation(async(sql,args)=>{
   const result=await writerPool.query(sql,args);
   if(raceProfile&&sql.includes('SELECT COALESCE(hp.allow_live_chat')){
    raceProfile=false;await q('UPDATE helper_profiles SET allow_live_chat=FALSE WHERE user_id=$1',[helper]);
   }
   return result;
  });
  expect((await profile(98,helper,'Stale live profile')).status).toBe(409);
  expect(raceProfile).toBe(false);
  await q('UPDATE helper_profiles SET allow_live_chat=TRUE WHERE user_id=$1',[helper]);
  mockQuery.mockImplementation((sql,args)=>writerPool.query(sql,args));
  // Empty newly resolved thread may not survive invalid key or envelope failure.
  const beforeThreads=(await q('SELECT count(*)::int n FROM conversations')).rows[0].n;
  profileKeyEnv={};
  expect((await profile(86,stranger,'Invalid key new thread')).status).toBe(503);
  profileKeyEnv=env;
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_profile_denied CHECK(false) NOT VALID');
  expect((await profile(87,stranger,'Invalid sidecar new thread')).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_profile_denied');
  expect((await q('SELECT count(*)::int n FROM conversations')).rows[0].n).toBe(beforeThreads);
  expect(await count()).toEqual(profileBaseline);expect(socket.broadcastToUser.mock.calls.length).toBe(profileFanout);
  const profileLock=await ownerPool.connect();
  try{
   await profileLock.query('BEGIN');
   await profileLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
   const blocked=await profile(90,helper,'Lifecycle profile denial');
   expect(blocked.code).toBe('55P03');
  }finally{await profileLock.query('ROLLBACK');profileLock.release();}
  expect(await count()).toEqual(profileBaseline);expect(socket.broadcastToUser.mock.calls.length).toBe(profileFanout);

  // Claim source fixtures: both unbound and exact bound guest_id allowed
  // under locked verified canonical email, competing foreign bound ID
  // and wrong email never read/claim their body.
  async function session(n,helperId,business,guestId,email='customer@example.invalid',body='Historical guest body'){
   const sid=id(n);
   await q("INSERT INTO guest_profile_chat_inbound(id,helper_id,business_id,guest_name,guest_email,message,guest_id,guest_access_token_hash,guest_token_expires_at,guest_history_access_code_expires_at) VALUES($1,$2,$3,'Synthetic Guest',$4,$5,$6,$7,NOW()+interval '1 day',NOW()+interval '1 day')",
    [sid,helperId,business,email,body,guestId,'c'.repeat(64)]);
   return sid;
  }
  const s1=await session(91,helper,null,null);
  const s2=await session(92,owner,4,customer,'customer@example.invalid','Business historical body');
  const foreignBound=await session(93,helper,null,stranger,'customer@example.invalid','Never claim foreign bound body');
  const otherEmail=await session(94,helper,null,null,'other@example.invalid','Never claim other email');
  await q("INSERT INTO guest_profile_chat_messages(session_id,sender_type,sender_name,message,created_at) VALUES($1,'guest','Synthetic Guest','Guest authored fixture',NOW()-interval '2 minutes'),($1,'helper','Synthetic Helper','Helper authored fixture',NOW()-interval '1 minute'),($1,'system_ai','AI','Do not claim AI fixture',NOW())",[s1]);
  const claimBefore=await count(),claimAt=writes.length,claimSockets=socket.broadcastToUser.mock.calls.length;
  const c=await claim();
  expect(c.status).toBe(200);expect(c.body.count).toBe(2);
  expect(c.body.claimed.map(x=>x.inquiryId).sort()).toEqual([s1,s2].sort());
  const {rows:claimedSessions}=await q('SELECT id,claimed_user_id,guest_id,claimed_conversation_id,guest_access_token_hash,guest_history_access_code_used_at IS NOT NULL AS consumed FROM guest_profile_chat_inbound WHERE id=ANY($1::uuid[]) ORDER BY id',[[s1,s2,foreignBound,otherEmail]]);
  expect(claimedSessions[0]).toMatchObject({id:s1,claimed_user_id:customer,guest_id:customer,claimed_conversation_id:personal,guest_access_token_hash:null,consumed:true});
  expect(claimedSessions[1]).toMatchObject({id:s2,claimed_user_id:customer,guest_id:customer,claimed_conversation_id:profileBusinessId,guest_access_token_hash:null,consumed:true});
  expect(claimedSessions[2]).toMatchObject({id:foreignBound,claimed_user_id:null,guest_id:stranger,claimed_conversation_id:null,consumed:false});
  expect(claimedSessions[3]).toMatchObject({id:otherEmail,claimed_user_id:null,guest_id:null,claimed_conversation_id:null,consumed:false});
  const {rows:copied}=await q("SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.content LIKE 'Guest inquiry from Synthetic Guest:%' OR m.content LIKE 'Helper reply from guest inquiry:%'");
  expect(copied).toHaveLength(3);
  for(const row of copied){expect(primary.decrypt(row,env)).toBe(row.content);expect([customer,helper]).toContain(row.sender_id);}
  expect(copied.map(r=>[r.conversation_id,r.sender_id,r.content]).sort()).toEqual([
   [personal,customer,'Guest inquiry from Synthetic Guest:\nGuest authored fixture'],
   [personal,helper,'Helper reply from guest inquiry:\nHelper authored fixture'],
   [profileBusinessId,customer,'Guest inquiry from Synthetic Guest:\nBusiness historical body'],
  ].sort());
  const claimWrites=writes.slice(claimAt).filter(r=>/INSERT INTO messages|INSERT INTO message_content_envelopes|UPDATE guest_profile_chat_inbound/i.test(r.sql));
  expect(claimWrites.filter(r=>/INSERT INTO messages/i.test(r.sql))).toHaveLength(3);
  expect(claimWrites.filter(r=>/INSERT INTO message_content_envelopes/i.test(r.sql))).toHaveLength(3);
  expect(claimWrites.filter(r=>/UPDATE guest_profile_chat_inbound/i.test(r.sql))).toHaveLength(2);
  expect(new Set(claimWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  // Historical claim intentionally has no new message-delivery intents.
  // The exact business history is now mirrored inside the claim transaction;
  // the existing postcommit system marker remains a separate mirror.
  const afterClaim=await count();
  expect(afterClaim.messages-claimBefore.messages).toBe(3);
  expect(afterClaim.envelopes-claimBefore.envelopes).toBe(3);
  expect(afterClaim.intents).toBe(claimBefore.intents);
  expect(afterClaim.hub-claimBefore.hub).toBe(2);
  const {rows:[businessClaimCopy]}=await q(`SELECT bm.content,bm.created_at AS mirrored_at,m.created_at AS primary_at,bc.business_id,bc.customer_id,bc.legacy_conversation_id
    FROM business_messages bm JOIN messages m ON m.id=bm.legacy_message_id JOIN business_conversations bc ON bc.id=bm.conversation_id
    WHERE m.id=$1`,[copied.find(x=>x.conversation_id===profileBusinessId).id]);
  expect(businessClaimCopy).toMatchObject({content:'Guest inquiry from Synthetic Guest:\nBusiness historical body',business_id:4,customer_id:customer,legacy_conversation_id:profileBusinessId});
  expect(businessClaimCopy.mirrored_at).toEqual(businessClaimCopy.primary_at);
  const claimMirror=writes.slice(claimAt).find(r=>/INSERT INTO business_messages/i.test(r.sql));
  expect(claimMirror.role+':'+claimMirror.pid+':'+claimMirror.xid).toEqual(claimWrites[0].role+':'+claimWrites[0].pid+':'+claimWrites[0].xid);
  expect(socket.broadcastToUser.mock.calls.length-claimSockets).toBe(4);
  const copyFanout=socket.broadcastToUser.mock.calls.length;
  expect((await claim()).body.count).toBe(0);
  expect(await count()).toEqual(afterClaim);expect(socket.broadcastToUser.mock.calls.length).toBe(copyFanout);

  // Claim with stale business/helper ownership cannot reroute private history.
  const stale=await session(95,stranger,4,null);
  const staleSqlAt=transactionsSql.length;
  expect((await claim()).status).toBe(409);
  const staleSql=transactionsSql.slice(staleSqlAt);
  const sessionRead=staleSql.find(sql=>sql.includes('FROM guest_profile_chat_inbound')&&sql.includes('FOR UPDATE SKIP LOCKED'));
  expect(sessionRead).not.toMatch(/guest_email,\s+message/);
  expect(staleSql.some(sql=>sql.includes('FROM guest_profile_chat_messages'))).toBe(false);
  expect(staleSql.some(sql=>sql.includes('FROM guest_profile_chat_inbound WHERE id=$1'))).toBe(false);
  expect((await q('SELECT claimed_user_id FROM guest_profile_chat_inbound WHERE id=$1',[stale])).rows[0].claimed_user_id).toBeNull();
  await q("UPDATE guest_profile_chat_inbound SET guest_email='stale-isolated@example.invalid' WHERE id=$1",[stale]);
  // Claim must use current verified retained account, not stale JWT email.
  await q('UPDATE users SET email_verified=FALSE WHERE id=$1',[customer]);
  expect((await claim()).status).toBe(403);
  await q('UPDATE users SET email_verified=TRUE,pseudonymized_at=NOW() WHERE id=$1',[customer]);
  expect((await claim()).status).toBe(403);
  await q('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[customer]);

  const failed=await session(96,stranger,null,null);
  await q("INSERT INTO guest_profile_chat_messages(session_id,sender_type,sender_name,message,created_at) VALUES($1,'guest','Synthetic Guest','First rollback body',NOW()-interval '2 minutes'),($1,'helper','Synthetic Helper','Second rollback body',NOW()-interval '1 minute')",[failed]);
  const claimThreads=(await q('SELECT count(*)::int n FROM conversations')).rows[0].n;
  claimFailAt=2;claimInserts=0;
  expect((await claim()).status).toBe(503);
  claimFailAt=0;
  expect(await count()).toEqual(afterClaim);
  expect((await q('SELECT count(*)::int n FROM conversations')).rows[0].n).toBe(claimThreads);
  expect((await q('SELECT claimed_user_id FROM guest_profile_chat_inbound WHERE id=$1',[failed])).rows[0].claimed_user_id).toBeNull();
  const helperLock=await ownerPool.connect();
  try{
   await helperLock.query('BEGIN');
   await helperLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[stranger]);
   const denied=await claim();expect(denied.code).toBe('55P03');
  }finally{await helperLock.query('ROLLBACK');helperLock.release();}
  expect(await count()).toEqual(afterClaim);
  expect(socket.broadcastToUser.mock.calls.length).toBe(copyFanout);
  expect((await claim()).body.count).toBe(1);
  const afterRecovered=await count();expect(afterRecovered.messages-afterClaim.messages).toBe(2);
  expect(afterRecovered.envelopes-afterClaim.envelopes).toBe(2);
  expect(afterRecovered.intents).toBe(afterClaim.intents);
  expect((await claim()).body.count).toBe(0);
  // Source OFF preserves existing legacy behavior (including old recipient
  // roster). No claim of legacy security: fixture is compatibility-only.
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  const legacyProfile=await profile(88,helper,'Legacy profile rollback');
  expect(legacyProfile.status).toBe(201);
  expect((await scheduledBody(88))[0].content_encrypted).toBeNull();
  const offRosterAt=socket.broadcastToUser.mock.calls.length;
  const legacyBusiness=await profile(89,owner,'Legacy business profile rollback',4);
  expect(legacyBusiness.status).toBe(201);
  expect(socket.broadcastToUser.mock.calls.slice(offRosterAt).filter(([,event])=>event==='profile_chat:new_message').map(([target])=>target))
   .toEqual(expect.arrayContaining([owner,agent,stranger]));
  const legacyClaim=await session(97,helper,null,null,'customer@example.invalid','Legacy claim rollback');
  // Isolate the previously deliberately mismatched historical bound session
  // so OFF proof cannot accidentally claim that separate synthetic record.
  await q("UPDATE guest_profile_chat_inbound SET guest_email='bound-isolated@example.invalid' WHERE id=$1",[foreignBound]);
  const offClaim=await claim();expect(offClaim.status).toBe(200);expect(offClaim.body.count).toBe(1);
  expect(offClaim.body.claimed[0].inquiryId).toBe(legacyClaim);
  expect((await q("SELECT e.message_id FROM messages m LEFT JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.content LIKE '%Legacy claim rollback'")).rows).toEqual([{message_id:null}]);
  // Exact Food contact primary path: no order/payment endpoint or external
  // notification provider. Existing restaurant-specific notification is a
  // separate postcommit effect; no new generic duplicate intent is added.
  checkpoint('food and shared cart');
  const food=require('../controllers/foodController'),shared=require('../controllers/sharedCartsController');
  const notify=require('../services/notificationService').sendNotification;
  const growth=require('../growth/emit').emitDomainEvent;
  const actualGrowth=jest.requireActual('../growth/emit').emitDomainEvent;
  const oldGrowth=process.env.GROWTH_TRACKING_HARD_OFF;
  process.env.GROWTH_TRACKING_HARD_OFF='true'; // actual existing safe OFF gate
  growth.mockImplementation((...args)=>actualGrowth(...args));
  await q("INSERT INTO food_restaurants(id,business_id,owner_user_id,display_name,status) VALUES(55,4,$1,'Synthetic Kitchen','active'),(56,4,$1,'Same Business Second Kitchen','active')",[owner]);
  await q("INSERT INTO businesses(id,user_id,is_active,business_name) VALUES(5,$1,true,'Second Fixture Business')",[stranger]);
  await q("INSERT INTO food_restaurants(id,business_id,owner_user_id,display_name,status) VALUES(57,5,$1,'Second Fixture Kitchen','active')",[stranger]);
  const foodCartInsert=primary.insertMessage,foodCartVerify=primary.verifyExistingPrimaryReplayShadow;
  primary.STAGE_PRIMARY_MESSAGES=true;
  let foodCartKeyEnv=env;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(['foodKeyed','cartKeyedId']).toContain(spec);expect(t).toBe(true);
   return foodCartInsert(client,spec,t,values,{stage:true,env:foodCartKeyEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>foodCartVerify(client,row,env));
  async function foodSend(request,message,restaurantId=55,user=customer,subject='Fixture subject'){
   const res=response();let err;
   await food.createRestaurantCustomerMessage({user:{id:user,first_name:'Synthetic',last_name:'Buyer',email:'fixture@example.invalid'},
    params:{restaurantId:String(restaurantId)},body:{clientMessageId:id(request),subject,message},get:()=>undefined},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  const foodCounts=async()=>({...await count(),food:(await q('SELECT count(*)::int n FROM food_restaurant_customer_messages')).rows[0].n});
  const foodWriteAt=writes.length,foodNotify=notify.mock.calls.length;
  const foodSent=await foodSend(101,'Food & question');
  expect(foodSent.status).toBe(201);
  const frow=foodSent.body.message;
  expect(frow).toMatchObject({restaurant_id:'55',business_id:'4',customer_user_id:customer,subject:'Fixture subject',message:'Food & question'});
  const {rows:[fprimary]}=await q('SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.id=$1',[frow.chat_message_id]);
  expect(fprimary).toMatchObject({conversation_id:foodSent.body.conversationId,sender_id:customer,content:'Fixture subject\n\nFood &amp; question',encryption_version:2});
  expect(primary.decrypt(fprimary,env)).toBe(fprimary.content);
  const foodWrites=writes.slice(foodWriteAt).filter(r=>/INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO food_restaurant_customer_messages/i.test(r.sql));
  expect(foodWrites).toHaveLength(3);expect(new Set(foodWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  expect(notify.mock.calls.slice(foodNotify).map(([entry])=>[entry.userId,entry.type])).toEqual([[owner,'food_restaurant_message']]);
  expect((await q('SELECT id FROM message_notification_outbox WHERE message_id=$1',[fprimary.id])).rows).toHaveLength(0);
  const {rows:[fmirror]}=await q(`SELECT bm.id,bm.content,bc.business_id,bc.customer_id,bc.legacy_conversation_id FROM business_messages bm JOIN business_conversations bc ON bc.id=bm.conversation_id WHERE bm.legacy_message_id=$1`,[fprimary.id]);
  expect(fmirror).toMatchObject({content:fprimary.content,business_id:4,customer_id:customer,legacy_conversation_id:fprimary.conversation_id});
  const fbase=await foodCounts(),fFanout=socket.broadcastToUser.mock.calls.length,fNotify=notify.mock.calls.length;
  expect((await foodSend(101,'Food & question')).status).toBe(200);
  expect((await foodSend(101,'Different food body')).status).toBe(409);
  expect((await foodSend(101,'Food & question',56)).status).toBe(409);
  expect((await foodSend(102,'Own restaurant',55,owner)).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[fprimary.id,profileDirect.content_encrypted]);
  expect((await foodSend(101,'Food & question')).status).toBe(503);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[fprimary.id,fprimary.content_encrypted]);
  await q("UPDATE business_messages SET content='Unrelated mirror' WHERE id=$1",[fmirror.id]);
  expect((await foodSend(101,'Food & question')).status).toBe(503);
  await q('UPDATE business_messages SET content=$2 WHERE id=$1',[fmirror.id,fprimary.content]);
  // Lost postcommit mirror: existing exact authenticated source is repaired
  // once by the real idempotent mirror without repeating notification.
  await q('DELETE FROM business_messages WHERE id=$1',[fmirror.id]);
  expect((await foodSend(101,'Food & question')).status).toBe(200);
  expect((await foodSend(101,'Food & question')).status).toBe(200);
  expect(await foodCounts()).toEqual(fbase);expect(socket.broadcastToUser.mock.calls.length).toBe(fFanout);expect(notify.mock.calls.length).toBe(fNotify);
  // Early venue lookup stale before lock; no rerouting into another owner.
  let venueRace=true;
  mockQuery.mockImplementation(async(sql,args)=>{
   const result=await writerPool.query(sql,args);
   if(venueRace&&sql.includes('FROM food_restaurants fr')&&sql.includes('owner.onboarding_completed')){
    venueRace=false;await q('UPDATE food_restaurants SET owner_user_id=$1 WHERE id=55',[stranger]);
   }
   return result;
  });
  expect((await foodSend(103,'Stale venue')).status).toBe(409);expect(venueRace).toBe(false);
  await q('UPDATE food_restaurants SET owner_user_id=$1 WHERE id=55',[owner]);
  mockQuery.mockImplementation((sql,args)=>writerPool.query(sql,args));
  const foodThreads=(await q('SELECT count(*)::int n FROM conversations')).rows[0].n;
  foodCartKeyEnv={};
  expect((await foodSend(104,'Bad food key',57)).status).toBe(503);
  foodCartKeyEnv=env;
  await q('ALTER TABLE food_restaurant_customer_messages ADD CONSTRAINT fixture_food_deny CHECK(false) NOT VALID');
  expect((await foodSend(105,'Failed food record',57)).status).toBe(500);
  await q('ALTER TABLE food_restaurant_customer_messages DROP CONSTRAINT fixture_food_deny');
  const foodLock=await ownerPool.connect();
  try{
   await foodLock.query('BEGIN');await foodLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
   expect((await foodSend(106,'Food lifecycle denial',57)).code).toBe('55P03');
  }finally{await foodLock.query('ROLLBACK');foodLock.release();}
  expect((await q('SELECT count(*)::int n FROM conversations')).rows[0].n).toBe(foodThreads);
  expect(await foodCounts()).toEqual(fbase);expect(notify.mock.calls.length).toBe(fNotify);

  // Actual shared-cart conversation path: immutable capability identity
  // and durable intent must commit with the primary body/envelope.
  const [cartId,otherCart,foreignCart,jobCart,job,product]=[111,112,113,114,115,116].map(id);
  await q('INSERT INTO jobs(id) VALUES($1)',[job]);
  await q("INSERT INTO marketplace_products(id,name,price_cents,currency) VALUES($1,'Fixture product',1250,'HTG')",[product]);
  await q("INSERT INTO shopping_carts(id,helper_id,job_id,name,currency) VALUES($1,$2,NULL,'Fixture parts','HTG'),($3,$2,NULL,'Another list','HTG'),($4,$5,NULL,'Foreign list','HTG'),($6,$2,$7,'Job list','HTG')",
   [cartId,helper,otherCart,foreignCart,stranger,jobCart,job]);
  await q('INSERT INTO shopping_cart_items(cart_id,product_id,quantity,unit_price_cents) VALUES($1,$2,2,1250),($1,$2,3,50)',[cartId,product]);
  async function share(request,cart=cartId,conv=personal,user=helper,extra={}){
   const res=response();await shared.shareCart({user:{id:user,first_name:'Synthetic',last_name:'Helper'},body:{
    cartId:cart,conversationId:conv,clientMessageId:request==null?null:id(request),...extra},headers:{},get:()=>undefined},res);
   return {status:res.statusCode,body:res.body};
  }
  const cartCounts=async()=>({...await count(),shares:(await q('SELECT count(*)::int n FROM shared_carts')).rows[0].n});
  const cartAt=writes.length,cartGrowthAt=growth.mock.calls.length;
  const posted=await share(121);expect(posted.status).toBe(201);
  const postedData=posted.body;expect(postedData.shareToken).toMatch(/^[a-f0-9]{64}$/);
  const bearers=require('../security/bearerTokens');
  const {rows:[shareRow]}=await q('SELECT id,cart_id,shared_by,customer_id,share_token FROM shared_carts WHERE id=$1',[postedData.sharedCartId]);
  expect(shareRow).toEqual({id:postedData.sharedCartId,cart_id:cartId,shared_by:helper,customer_id:customer,share_token:bearers.hashBearerToken(postedData.shareToken)});
  expect(shareRow.share_token).not.toBe(postedData.shareToken);
  const {rows:[card]}=await q('SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.id=$1',[postedData.messageId]);
  expect(card).toMatchObject({conversation_id:personal,sender_id:helper,message_type:'text',encryption_version:2});
  expect(primary.decrypt(card,env)).toBe(card.content);
  expect(card.attachments).toEqual([{type:'shared_cart',shared_cart_id:postedData.sharedCartId,cart_name:'Fixture parts',item_count:2,total_cents:2650,currency:'HTG'}]);
  expect(JSON.stringify(card.attachments)).not.toContain(postedData.shareToken);expect(JSON.stringify(card.attachments)).not.toContain(shareRow.share_token);
  const {rows:intent}=await q('SELECT recipient_id,conversation_id,payload FROM message_notification_outbox WHERE message_id=$1',[card.id]);
  expect(intent).toEqual([{recipient_id:customer,conversation_id:personal,payload:expect.objectContaining({body:'Fixture parts: 2 items',messageId:card.id})}]);
  const cartWrites=writes.slice(cartAt).filter(r=>/INSERT INTO shared_carts|INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox|UPDATE conversations/i.test(r.sql));
  expect(cartWrites).toHaveLength(5);expect(new Set(cartWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  expect(growth.mock.calls.slice(cartGrowthAt)).toHaveLength(1);
  expect(growth.mock.calls.at(-1)[1]).toBe('marketplace.cart_shared');expect(growth.mock.calls.at(-1)[2]).toEqual({entity_id:postedData.sharedCartId});
  const cbase=await cartCounts(),cGrowth=growth.mock.calls.length;
  const retry=await share(121);
  expect(retry).toEqual({status:409,body:{error:expect.any(String),code:'shared_cart_already_posted',sharedCartId:postedData.sharedCartId,messageId:card.id,tokenReissue:false}});
  expect(retry.body).not.toHaveProperty('shareToken');expect(retry.body).not.toHaveProperty('shareUrl');
  await q("UPDATE shared_carts SET expires_at=NOW()-interval '1 day' WHERE id=$1",[postedData.sharedCartId]);
  const expiredReplay=await share(121);expect(expiredReplay.body.code).toBe('shared_cart_request_conflict');
  expect(expiredReplay.body).not.toHaveProperty('sharedCartId');
  await q('UPDATE shared_carts SET expires_at=NULL WHERE id=$1',[postedData.sharedCartId]);
  await q('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
  expect((await share(134)).status).toBe(403);
  await q('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[customer]);
  expect((await share(121,otherCart)).body.code).toBe('shared_cart_request_conflict');
  expect((await share(122,foreignCart)).status).toBe(404);
  expect((await share(123,cartId,personal,stranger)).status).toBe(403);
  expect((await share(124,cartId,personal,helper,{customerId:stranger})).status).toBe(403);
  expect((await share(125,jobCart)).status).toBe(409);
  expect((await share(81)).body.code).toBe('shared_cart_request_conflict'); // preexisting foreign sender/body key
  expect((await share(null)).body.code).toBe('shared_cart_request_required');
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[card.id,fprimary.content_encrypted]);
  const badReplay=await share(121);expect(badReplay.status).toBe(409);expect(badReplay.body).not.toHaveProperty('sharedCartId');
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[card.id,card.content_encrypted]);
  expect(await cartCounts()).toEqual(cbase);expect(growth.mock.calls.length).toBe(cGrowth);
  // Actual concurrent retries serialize at the conversation row and
  // cannot both create a capability/card/intent.
  const simultaneous=await Promise.all([share(126),share(126)]);
  expect(simultaneous.map(r=>r.status).sort()).toEqual([201,409]);
  const afterConcurrent=await cartCounts();
  expect(afterConcurrent.shares-cbase.shares).toBe(1);
  expect(afterConcurrent.messages-cbase.messages).toBe(1);
  expect(afterConcurrent.envelopes-cbase.envelopes).toBe(1);
  expect(afterConcurrent.intents-cbase.intents).toBe(1);
  // Real failed sidecar, durable intent, invalid key and injected growth
  // failure all roll the *same* share+card transaction back; no token.
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_cart_shadow CHECK(false) NOT VALID');
  expect((await share(127)).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_cart_shadow');
  await q(`CREATE FUNCTION fixture_rewrite_cart() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    NEW.attachments='[]'::jsonb; RETURN NEW; END$$;
    CREATE TRIGGER fixture_rewrite_cart BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION fixture_rewrite_cart()`);
  expect((await share(135)).status).toBe(503);
  await q('DROP TRIGGER fixture_rewrite_cart ON messages');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_cart_intent CHECK(false) NOT VALID');
  expect((await share(128)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_cart_intent');
  foodCartKeyEnv={};expect((await share(129)).status).toBe(503);foodCartKeyEnv=env;
  growth.mockRejectedValueOnce(Error('synthetic event failure'));
  expect((await share(130)).status).toBe(500);
  const cartLock=await ownerPool.connect();
  try{
   await cartLock.query('BEGIN');await cartLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[helper]);
   expect((await share(131)).status).toBe(503);
  }finally{await cartLock.query('ROLLBACK');cartLock.release();}
  expect(await cartCounts()).toEqual(afterConcurrent);
  // Standalone link remains existing behavior even with primary stage ON.
  const standalone=await share(132,cartId,null);
  expect(standalone.status).toBe(201);expect(standalone.body.messageId).toBeNull();
  expect((await cartCounts()).shares).toBe(afterConcurrent.shares+1);
  expect((await cartCounts()).messages).toBe(afterConcurrent.messages);
  // Gate OFF normal restaurant and cart callers still emit original
  // legacy bodies, no new ciphertext.
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  expect((await foodSend(107,'Legacy food message')).status).toBe(201);
  expect((await scheduledBody(107))[0].content_encrypted).toBeNull();
  const legacyCart=await share(133);expect(legacyCart.status).toBe(201);
  expect((await scheduledBody(133))[0].content_encrypted).toBeNull();
  if(oldGrowth===undefined)delete process.env.GROWTH_TRACKING_HARD_OFF;else process.env.GROWTH_TRACKING_HARD_OFF=oldGrowth;



  checkpoint('agreement share');
  // Actual text agreement share controller. Same domain row, original,
  // authenticated shadow, marker link and durable intent commit together.
  const agreementsController=require('../controllers/chatAgreementsController');
  const agreementInsert=primary.insertMessage,agreementVerify=primary.verifyExistingPrimaryReplayShadow;
  let agreementEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);
   return agreementInsert(client,spec,t,values,{stage:true,env:agreementEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>agreementVerify(client,row,env));
  async function agreementShare(request,conv=personal,user=helper,extra={},file=null){
   const res=response();let err;
   await agreementsController.shareAgreement({user:{id:user,first_name:'Synthetic',last_name:'Provider'},
    body:{conversationId:conv,clientRequestId:request==null?null:id(request),title:'Synthetic terms',bodyText:'Fixture terms',preface:'Fixture preface',requiredBeforeSchedule:true,...extra},file,headers:{},get:()=>undefined},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  const agreementCounts=async()=>({...await count(),agreements:(await q('SELECT count(*)::int n FROM chat_agreements')).rows[0].n});
  const agreementAt=writes.length;
  const agreed=await agreementShare(141);
  expect(agreed.status).toBe(201);
  const {agreement:agreementCard,message:agreementMessage,marker}=agreed.body;
  expect(agreementCard).toMatchObject({conversation_id:personal,title:'Synthetic terms',body_text:'Fixture terms',required_before_schedule:true,tokenOnFile:true});
  expect(agreementCard).not.toHaveProperty('token');
  const {rows:[agreementRow]}=await q('SELECT * FROM chat_agreements WHERE id=$1',[agreementCard.id]);
  expect(agreementRow).toMatchObject({conversation_id:personal,helper_id:helper,shared_by:helper,message_id:agreementMessage.id});
  expect(agreementRow.token).toMatch(/^v1\./);expect(marker).toContain('|none|shared|v1|');
  const [agreementPrimary]=await scheduledBody(141);
  expect(agreementPrimary).toMatchObject({id:agreementMessage.id,conversation_id:personal,sender_id:helper,content:'Fixture preface\n'+marker,encryption_version:2});
  expect(primary.decrypt(agreementPrimary,env)).toBe(agreementPrimary.content);
  const {rows:agreementIntents}=await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[agreementMessage.id]);
  expect(agreementIntents).toEqual([{recipient_id:customer,payload:expect.objectContaining({body:agreementPrimary.content,messageId:agreementMessage.id})}]);
  const agreementWrites=writes.slice(agreementAt);
  expect(agreementWrites.filter(r=>/INSERT INTO chat_agreements|INSERT INTO messages|INSERT INTO message_content_envelopes|UPDATE chat_agreements|INSERT INTO message_notification_outbox/i.test(r.sql))).toHaveLength(5);
  expect(new Set(agreementWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  const agreementBase=await agreementCounts(),agreementFanout=socket.broadcastToConversation.mock.calls.length;
  expect((await agreementShare(141)).status).toBe(200);
  expect((await agreementShare(141,personal,helper,{bodyText:'Different terms'})).status).toBe(409);
  expect((await agreementShare(141,personal,helper,{preface:'Different marker preface'})).status).toBe(409);
  expect((await agreementShare(141,foreign,helper)).status).toBe(409);
  expect((await agreementShare(142,personal,customer)).status).toBe(403);
  expect((await agreementShare(142,personal,stranger)).status).toBe(403);
  expect((await agreementShare(142,personal,helper,{businessId:5})).status).toBe(403);
  expect((await agreementShare(null)).status).toBe(400);
  expect((await agreementShare(142,personal,helper,{attachmentKey:'synthetic'})).status).toBe(503);
  expect((await agreementShare(142,personal,helper,{}, {mimetype:'application/pdf'})).status).toBe(503);
  expect(await agreementCounts()).toEqual(agreementBase);
  expect(socket.broadcastToConversation.mock.calls.length).toBe(agreementFanout);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',agreementPrimary.id]);
  expect((await agreementShare(141)).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[agreementPrimary.content_encrypted,agreementPrimary.id]);
  agreementEnv={};
  expect((await agreementShare(143)).status).toBe(503);
  agreementEnv=env;
  await q('ALTER TABLE chat_agreements ADD CONSTRAINT fixture_agreement_bind_deny CHECK(message_id IS NULL) NOT VALID');
  expect((await agreementShare(143)).status).toBe(500);
  await q('ALTER TABLE chat_agreements DROP CONSTRAINT fixture_agreement_bind_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_agreement_intent_deny CHECK(false) NOT VALID');
  expect((await agreementShare(143)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_agreement_intent_deny');
  expect(await agreementCounts()).toEqual(agreementBase);
  const agreementLock=await ownerPool.connect();
  try{
   await agreementLock.query('BEGIN');
   await agreementLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[helper]);
   expect((await agreementShare(143)).status).toBe(500);
  }finally{await agreementLock.query('ROLLBACK');agreementLock.release();}
  expect(await agreementCounts()).toEqual(agreementBase);
  const concurrentAgreement=await Promise.all([agreementShare(144),agreementShare(144)]);
  expect(concurrentAgreement.map(r=>r.status).sort()).toEqual([200,201]);
  expect((await agreementCounts()).agreements).toBe(agreementBase.agreements+1);
  const businessAgreement=await agreementShare(146,linked,owner,{businessId:4});
  expect(businessAgreement.status).toBe(201);
  const {rows:[businessAgreementRow]}=await q('SELECT business_id,helper_id,shared_by FROM chat_agreements WHERE id=$1',[businessAgreement.body.agreement.id]);
  expect(businessAgreementRow).toEqual({business_id:'4',helper_id:agent,shared_by:owner});
  expect((await agreementShare(147,linked,stranger)).status).toBe(403);
  expect((await agreementShare(147,linked,owner,{businessId:5})).status).toBe(403);
  const businessIntentRecipients=(await q('SELECT recipient_id FROM message_notification_outbox WHERE message_id=$1 ORDER BY recipient_id',[businessAgreement.body.message.id])).rows.map(r=>r.recipient_id);
  expect(businessIntentRecipients).toEqual([customer,agent].sort());
  const assignedAgreement=await agreementShare(147,linked,agent);
  expect(assignedAgreement.status).toBe(201);
  await q("UPDATE business_members SET status='inactive' WHERE member_id=$1 AND business_id=4",[agent]);
  expect((await agreementShare(147,linked,agent)).status).toBe(403);
  const revokedAgreement=await agreementShare(148,linked,owner);
  expect(revokedAgreement.status).toBe(201);
  expect((await q('SELECT recipient_id FROM message_notification_outbox WHERE message_id=$1',[revokedAgreement.body.message.id])).rows).toEqual([{recipient_id:customer}]);
  await q("UPDATE business_members SET status='active' WHERE member_id=$1 AND business_id=4",[agent]);

  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  expect((await agreementShare(145)).status).toBe(201);
  expect((await scheduledBody(145))[0].content_encrypted).toBeNull();


  checkpoint('booking create');
  // Actual booking creation, including genuine availability and agreement
  // checks, domain event writer and scope policy. Payment/settlement refused.
  const bookingController=require('../controllers/chatBookingRequestsController');
  const bookingGrowthProps=require('../growth/emit').serviceEventProps;
  bookingGrowthProps.mockImplementation(jest.requireActual('../growth/emit').serviceEventProps);
  process.env.GROWTH_TRACKING_HARD_OFF='true';
  await q("UPDATE users SET role='helper',timezone='UTC' WHERE id=$1",[helper]);
  await q("UPDATE chat_agreements SET status='accepted' WHERE conversation_id=ANY($1::uuid[])",[[personal,linked]]);
  const [businessService,otherBusinessService]=[151,152].map(id);
  await q("INSERT INTO business_services(id,business_id,name,duration_minutes,base_price_cents,created_by_id) VALUES($1,4,'Synthetic booking service',60,1000,$2),($3,5,'Foreign service',60,1000,$4)",[businessService,owner,otherBusinessService,stranger]);
  await q("INSERT INTO helper_services(id,user_id,name) VALUES(151,$1,'Fixture helper service'),(152,$2,'Foreign helper service')",[helper,stranger]);
  const bookingInsert=primary.insertMessage,bookingVerify=primary.verifyExistingPrimaryReplayShadow;
  let bookingEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);
   return bookingInsert(client,spec,t,values,{stage:true,env:bookingEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>bookingVerify(client,row,env));
  async function createBooking(request,conv=personal,user=customer,extra={}){
   const res=response();let err;
   await bookingController.createChatBookingRequest({user:{id:user,first_name:'Synthetic',last_name:'Actor'},
    body:{conversationId:conv,clientRequestId:request==null?null:id(request),requestedDate:'2030-04-20',start:'10:00',end:'11:00',serviceName:'Fixture service',description:'Fixture description',timezone:'UTC',...extra},headers:{},get:()=>undefined},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  const bookingCounts=async()=>({...await count(),bookings:(await q('SELECT count(*)::int n FROM booking_requests')).rows[0].n,
   appointments:(await q('SELECT count(*)::int n FROM business_appointments')).rows[0].n});
  const initialBookingCounts=await bookingCounts();
  await q("UPDATE chat_agreements SET status='shared' WHERE id=$1",[agreementCard.id]);
  const blockedAgreementBooking=await createBooking(153,personal,customer,{serviceId:151});
  expect(blockedAgreementBooking.status).toBe(409);
  expect(blockedAgreementBooking.body.code).toBe('agreement_required');
  await q("UPDATE chat_agreements SET status='accepted' WHERE id=$1",[agreementCard.id]);
  await q("INSERT INTO availability_blocks(helper_id,start_time,end_time,type) VALUES($1,$2,$3,'unavailable')",[helper,new Date('2030-04-20T09:30:00'),new Date('2030-04-20T10:30:00')]);
  const blockedSlot=await createBooking(153,personal,customer,{serviceId:151});
  expect(blockedSlot.status).toBe(409);expect(blockedSlot.body.code).toBe('helper_unavailable');
  await q('DELETE FROM availability_blocks WHERE helper_id=$1',[helper]);
  expect(await bookingCounts()).toEqual(initialBookingCounts);
  const bookingAt=writes.length,bookingGrowthAt=growth.mock.calls.length;
  const bookingCreated=await createBooking(153,personal,customer,{serviceId:151});
  expect(bookingCreated.status).toBe(201);
  expect(bookingCreated.body.booking).toMatchObject({status:'pending',customer_id:customer,helper_id:helper,conversation_id:personal,service_id:'151',appointment_id:null});
  const [bookingPrimary]=await scheduledBody(153);
  expect(bookingPrimary).toMatchObject({conversation_id:personal,sender_id:customer,encryption_version:2});
  expect(bookingPrimary.content).toContain(bookingCreated.body.marker);
  expect(primary.decrypt(bookingPrimary,env)).toBe(bookingPrimary.content);
  const {rows:bookingIntents}=await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[bookingPrimary.id]);
  expect(bookingIntents).toEqual([{recipient_id:helper,payload:expect.objectContaining({body:bookingPrimary.content,messageId:bookingPrimary.id})}]);
  const bookingWrites=writes.slice(bookingAt);
  expect(bookingWrites.filter(r=>/INSERT INTO booking_requests|INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox/i.test(r.sql))).toHaveLength(4);
  expect(new Set(bookingWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  expect(growth.mock.calls.slice(bookingGrowthAt)).toHaveLength(1);
  expect(growth.mock.calls.at(-1)[1]).toBe('booking.requested');
  const bookingBase=await bookingCounts(),bookingFanout=socket.broadcastToConversation.mock.calls.length;
  expect((await createBooking(153,personal,customer,{serviceId:151})).status).toBe(200);
  expect((await createBooking(153,personal,customer,{serviceId:151,description:'Different request'})).status).toBe(409);
  expect((await createBooking(153,personal,helper,{serviceId:151})).status).toBe(409);
  expect((await createBooking(153,linked,customer,{serviceId:businessService})).status).toBe(409);
  await q("UPDATE booking_requests SET status='accepted' WHERE id=$1",[bookingCreated.body.booking.id]);
  expect((await createBooking(153,personal,customer,{serviceId:151})).status).toBe(409);
  await q("UPDATE booking_requests SET status='pending' WHERE id=$1",[bookingCreated.body.booking.id]);

  expect((await createBooking(154,personal,stranger)).status).toBe(403);
  expect((await createBooking(154,personal,customer,{helperId:stranger})).status).toBe(403);
  expect((await createBooking(154,personal,customer,{businessId:4})).status).toBe(403);
  expect((await createBooking(154,personal,customer,{serviceId:152})).status).toBe(403);
  expect((await createBooking(null)).status).toBe(400);
  expect(await bookingCounts()).toEqual(bookingBase);
  expect(socket.broadcastToConversation.mock.calls.length).toBe(bookingFanout);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',bookingPrimary.id]);
  expect((await createBooking(153,personal,customer,{serviceId:151})).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[bookingPrimary.content_encrypted,bookingPrimary.id]);
  bookingEnv={};expect((await createBooking(154)).status).toBe(503);bookingEnv=env;
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_booking_message_deny CHECK(false) NOT VALID');
  expect((await createBooking(154)).status).toBe(500);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_booking_message_deny');
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_booking_sidecar_deny CHECK(false) NOT VALID');
  expect((await createBooking(154)).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_booking_sidecar_deny');

  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_booking_intent_deny CHECK(false) NOT VALID');
  expect((await createBooking(154)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_booking_intent_deny');
  growth.mockRejectedValueOnce(Error('synthetic booking growth failure'));
  expect((await createBooking(154)).status).toBe(500);
  expect(await bookingCounts()).toEqual(bookingBase);
  const bookingLock=await ownerPool.connect();
  try{
   await bookingLock.query('BEGIN');await bookingLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
   expect((await createBooking(154)).status).toBe(500);
  }finally{await bookingLock.query('ROLLBACK');bookingLock.release();}
  expect(await bookingCounts()).toEqual(bookingBase);
  const providerBooking=await createBooking(155,linked,owner,{businessId:4,serviceId:businessService});
  expect(providerBooking.status).toBe(201);
  expect(providerBooking.body.booking).toMatchObject({status:'counter_proposed',business_id:4,helper_id:agent,customer_id:customer,service_id:businessService});
  expect((await createBooking(156,linked,stranger)).status).toBe(403);
  expect((await createBooking(156,linked,owner,{serviceId:otherBusinessService})).status).toBe(403);
  expect((await createBooking(156,linked,owner,{businessId:5})).status).toBe(403);
  await q("UPDATE business_members SET status='inactive' WHERE business_id=4 AND member_id=$1",[agent]);
  expect((await createBooking(156,linked,owner,{serviceId:businessService})).status).toBe(403);
  await q("UPDATE business_members SET status='active' WHERE business_id=4 AND member_id=$1",[agent]);
  await q("INSERT INTO business_appointments(business_id,service_id,start_time,end_time,status,base_price_cents,final_price_cents) VALUES(4,$1,$2,$3,'confirmed',1000,1000)",[businessService,new Date('2030-04-20T10:00:00'),new Date('2030-04-20T11:00:00')]);
  const businessBusy=await createBooking(156,linked,customer,{serviceId:businessService});
  expect(businessBusy.status).toBe(409);expect(businessBusy.body.code).toBe('slot_conflict');
  await q('DELETE FROM business_appointments WHERE business_id=4 AND service_id=$1',[businessService]);

  const businessCustomerBooking=await createBooking(156,linked,customer,{serviceId:businessService});
  expect(businessCustomerBooking.status).toBe(201);
  expect(businessCustomerBooking.body.booking.status).toBe('pending');
  const concurrentBooking=await Promise.all([createBooking(157),createBooking(157)]);
  expect(concurrentBooking.map(r=>r.status).sort()).toEqual([200,201]);
  expect((await bookingCounts()).bookings).toBe(bookingBase.bookings+3);
  expect((await bookingCounts()).appointments).toBe(bookingBase.appointments);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  expect((await createBooking(158,linked,customer,{serviceId:businessService})).status).toBe(201);
  expect((await scheduledBody(158))[0].content_encrypted).toBeNull();
  const legacyBefore=await bookingCounts();
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_booking_legacy_message_deny CHECK(false) NOT VALID');
  expect((await createBooking(159,linked,customer,{serviceId:businessService})).status).toBe(201);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_booking_legacy_message_deny');
  expect(await scheduledBody(159)).toEqual([]);
  expect(await bookingCounts()).toEqual({...legacyBefore,bookings:legacyBefore.bookings+1});

  if(oldGrowth===undefined)delete process.env.GROWTH_TRACKING_HARD_OFF;else process.env.GROWTH_TRACKING_HARD_OFF=oldGrowth;


  checkpoint('quote share');
  // Actual quote share existing transaction, real quote policy, native
  // currency snapshot trigger and exact message/share replay. No settlement.
  const quoteController=require('../controllers/chatQuotesController');
  const quotePolicy=require('../services/businessOwner/policyService');
  await q("UPDATE businesses SET currency_code='HTG' WHERE id=4; UPDATE businesses SET currency_code='USD' WHERE id=5");
  await q("INSERT INTO business_operating_policies(business_id,quote_approval_cents,version) VALUES(4,1000,7)");
  await q("INSERT INTO team_permissions VALUES(4,'quotes.create'),(5,'quotes.send'),(6,'quotes.edit'); INSERT INTO team_role_permissions VALUES(1,4,true),(1,5,true),(1,6,true)");
  const quoteInsert=primary.insertMessage,quoteVerify=primary.verifyExistingPrimaryReplayShadow;
  let quoteEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);
   return quoteInsert(client,spec,t,values,{stage:true,env:quoteEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>quoteVerify(client,row,env));
  async function shareQuote(request,conv=personal,user=helper,extra={}){
   const res=response();let err;
   const kind=conv===linked?'business':'helper';
   const fields=extra.quoteId?{}:{title:'Synthetic quote',line_items:[{description:'Fixture labor',quantity:2,unit_price_cents:1250}],tax_rate:6};
   await quoteController.shareQuote({user:{id:user,first_name:'Synthetic',last_name:'Provider'},
    body:{kind,conversationId:conv,clientRequestId:request==null?null:id(request),expected_currency_code:kind==='business'?'HTG':'USD',preface:'Fixture quote preface',...fields,...extra},headers:{},get:()=>undefined},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  const quoteCounts=async()=>({...await count(),
   helpers:(await q('SELECT count(*)::int n FROM helper_quotes')).rows[0].n,
   business:(await q('SELECT count(*)::int n FROM business_quotes')).rows[0].n,
   shares:(await q('SELECT count(*)::int n FROM chat_quote_shares')).rows[0].n,
   audit:(await q('SELECT count(*)::int n FROM business_audit_log')).rows[0].n});
  const quoteAt=writes.length;
  const helperQuote=await shareQuote(161);
  expect(helperQuote.status).toBe(201);
  expect(helperQuote.body.quote).toMatchObject({kind:'helper',currency_code:'USD',status:'sent',subtotal_cents:2500,total_cents:2650,tokenOnFile:true});
  expect(helperQuote.body.quote).not.toHaveProperty('token');
  const [quotePrimary]=await scheduledBody(161);
  expect(quotePrimary).toMatchObject({id:helperQuote.body.message.id,conversation_id:personal,sender_id:helper,encryption_version:2});
  expect(quotePrimary.content).toBe('Fixture quote preface\n'+helperQuote.body.marker);
  expect(primary.decrypt(quotePrimary,env)).toBe(quotePrimary.content);
  const {rows:[quoteShareRow]}=await q('SELECT * FROM chat_quote_shares WHERE client_request_id=$1',[id(161)]);
  expect(quoteShareRow).toMatchObject({quote_id:helperQuote.body.quote.id,quote_kind:'helper',message_id:quotePrimary.id,conversation_id:personal,shared_by:helper,status_at_share:'sent'});
  const {rows:[helperQuoteRow]}=await q('SELECT * FROM helper_quotes WHERE id=$1',[helperQuote.body.quote.id]);
  expect(helperQuoteRow.token).toMatch(/^v1\./);expect(helperQuote.body.marker).toContain('|none|sent|2650|');
  const {rows:quoteIntents}=await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[quotePrimary.id]);
  expect(quoteIntents).toEqual([{recipient_id:customer,payload:expect.objectContaining({body:quotePrimary.content,messageId:quotePrimary.id})}]);
  const quoteWrites=writes.slice(quoteAt);
  expect(quoteWrites.filter(r=>/INSERT INTO helper_quotes|INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox|INSERT INTO chat_quote_shares/i.test(r.sql))).toHaveLength(5);
  expect(new Set(quoteWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  const quoteBase=await quoteCounts(),quoteFanout=socket.broadcastToConversation.mock.calls.length;
  expect((await shareQuote(161)).status).toBe(200);
  expect((await shareQuote(161,personal,helper,{line_items:[{description:'Other terms same price',quantity:2,unit_price_cents:1250}]})).status).toBe(409);
  expect((await shareQuote(161,personal,helper,{preface:'Different text'})).status).toBe(409);
  expect((await shareQuote(161,personal,helper,{quoteId:helperQuote.body.quote.id})).status).toBe(409);
  expect((await shareQuote(161,foreign,helper)).status).toBe(409);
  expect((await shareQuote(162,personal,customer)).status).toBe(403);
  expect((await shareQuote(162,personal,stranger)).status).toBe(403);
  expect((await shareQuote(162,personal,helper,{preface:'[quote:helper|foreign]'})).status).toBe(400);
  expect((await shareQuote(null)).status).toBe(400);
  expect(await quoteCounts()).toEqual(quoteBase);expect(socket.broadcastToConversation.mock.calls.length).toBe(quoteFanout);
  await q('UPDATE chat_quote_shares SET message_id=$1 WHERE id=$2',[bookingPrimary.id,quoteShareRow.id]);
  expect((await shareQuote(161)).status).toBe(409);
  await q('UPDATE chat_quote_shares SET message_id=$1 WHERE id=$2',[quotePrimary.id,quoteShareRow.id]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',quotePrimary.id]);
  expect((await shareQuote(161)).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[quotePrimary.content_encrypted,quotePrimary.id]);
  await q("UPDATE helper_quotes SET status='accepted' WHERE id=$1",[helperQuote.body.quote.id]);
  expect((await shareQuote(161)).status).toBe(409);
  await q("UPDATE helper_quotes SET status='sent' WHERE id=$1",[helperQuote.body.quote.id]);
  quoteEnv={};expect((await shareQuote(162)).status).toBe(503);quoteEnv=env;
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_quote_shadow_deny CHECK(false) NOT VALID');
  expect((await shareQuote(162)).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_quote_shadow_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_quote_intent_deny CHECK(false) NOT VALID');
  expect((await shareQuote(162)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_quote_intent_deny');
  await q('ALTER TABLE chat_quote_shares ADD CONSTRAINT fixture_quote_link_deny CHECK(false) NOT VALID');
  expect((await shareQuote(162)).status).toBe(500);
  await q('ALTER TABLE chat_quote_shares DROP CONSTRAINT fixture_quote_link_deny');
  const quoteLock=await ownerPool.connect();
  try{
   await quoteLock.query('BEGIN');await quoteLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[helper]);
   expect((await shareQuote(162)).status).toBe(500);
  }finally{await quoteLock.query('ROLLBACK');quoteLock.release();}
  expect(await quoteCounts()).toEqual(quoteBase);
  const businessQuoteAt=writes.length;
  const businessQuote=await shareQuote(163,linked,owner,{businessId:4});
  expect(businessQuote.status).toBe(201);
  expect(businessQuote.body.quote).toMatchObject({kind:'business',currency_code:'HTG',subtotal_cents:2500,total_cents:2650,status:'sent'});
  const businessQuoteWrites=writes.slice(businessQuoteAt);
  expect(businessQuoteWrites.filter(r=>/INSERT INTO business_quotes|INSERT INTO business_audit_log|INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox|INSERT INTO chat_quote_shares/i.test(r.sql))).toHaveLength(7);
  const primaryPublicationWrites=businessQuoteWrites.filter(r=>!/^(?:INSERT INTO business_messages|UPDATE business_conversations|UPDATE business_messages)\b/i.test(r.sql.trim()));
  expect(new Set(primaryPublicationWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  // The postcommit mirror is intentionally not certified atomic.
  expect(businessQuoteWrites.some(r=>/INSERT INTO business_messages/i.test(r.sql))).toBe(true);
  const {rows:[publication]}=await q("SELECT * FROM business_audit_log WHERE target_id=$1 AND action='business.quote.published'",[businessQuote.body.quote.id]);
  expect(publication.after_state).toMatchObject({currency_code:'HTG',total_cents:2650,policy_version:7,authorization:'owner'});
  expect((await q('SELECT recipient_id FROM message_notification_outbox WHERE message_id=$1 ORDER BY recipient_id',[businessQuote.body.message.id])).rows.map(r=>r.recipient_id)).toEqual([customer,agent].sort());

  const businessQuoteBase=await quoteCounts();
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_quote_original_deny CHECK(false) NOT VALID');
  expect((await shareQuote(164,linked,owner)).status).toBe(500);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_quote_original_deny');
  await q('ALTER TABLE business_audit_log ADD CONSTRAINT fixture_quote_audit_deny CHECK(false) NOT VALID');
  expect((await shareQuote(164,linked,owner)).status).toBe(500);
  await q('ALTER TABLE business_audit_log DROP CONSTRAINT fixture_quote_audit_deny');
  await q('ALTER TABLE chat_quote_shares ADD CONSTRAINT fixture_business_quote_share_deny CHECK(false) NOT VALID');
  expect((await shareQuote(164,linked,owner)).status).toBe(500);
  await q('ALTER TABLE chat_quote_shares DROP CONSTRAINT fixture_business_quote_share_deny');
  expect(await quoteCounts()).toEqual(businessQuoteBase);

  expect((await shareQuote(163,linked,owner,{businessId:4})).status).toBe(200);
  expect((await shareQuote(164,linked,owner,{businessId:5})).status).toBe(403);
  expect((await shareQuote(164,linked,owner,{expected_currency_code:'USD'})).status).toBe(409);
  expect((await shareQuote(164,linked,stranger)).status).toBe(403);
  const deniedQuick=await shareQuote(164,linked,agent);
  expect(deniedQuick.status).toBe(409);expect(deniedQuick.body.code).toBe('quote_approval_required');
  expect(await quoteCounts()).toEqual(businessQuoteBase);
  const {rows:[draft]}=await q("INSERT INTO business_quotes(business_id,client_name,title,line_items,subtotal_cents,tax_rate,total_cents,status,created_by,currency_code) VALUES(4,'Fixture customer','Fixture draft',$2::jsonb,2500,6,2650,'draft',$1,'HTG') RETURNING id",[agent,JSON.stringify([{description:'Fixture draft labor',quantity:2,unit_price:12.5,unit_price_cents:1250}])]);
  const unapproved=await shareQuote(165,linked,agent,{quoteId:draft.id});
  expect(unapproved.status).toBe(409);
  await expect(quotePolicy.approveQuote(4,agent,draft.id,{})).rejects.toMatchObject({code:'self_approval_forbidden'});
  await quotePolicy.approveQuote(4,owner,draft.id,{note:'Fixture independent approval',reviewToken:await quotePolicy.quoteApprovalReviewToken({query:q},4,draft.id)});
  await q('UPDATE business_quotes SET total_cents=2800 WHERE id=$1',[draft.id]);
  const changedApproval=await shareQuote(165,linked,agent,{quoteId:draft.id});
  expect(changedApproval.status).toBe(409);expect(changedApproval.body.code).toBe('quote_approval_required');
  await q('UPDATE business_quotes SET total_cents=2650 WHERE id=$1',[draft.id]);

  const approved=await shareQuote(165,linked,agent,{quoteId:draft.id});
  expect(approved.status).toBe(201);expect(approved.body.quote.id).toBe(String(draft.id));
  const {rows:[approvedPublication]}=await q("SELECT * FROM business_audit_log WHERE target_type='business_quotes' AND target_id=$1 AND action='business.quote.published'",[String(draft.id)]);
  expect(approvedPublication.after_state).toMatchObject({currency_code:'HTG',total_cents:2650,policy_version:7,approved_by:owner,created_by:agent,authorization:'independent_approval'});
  const approvedBase=await quoteCounts();
  expect((await shareQuote(165,linked,agent,{quoteId:draft.id})).status).toBe(200);
  expect((await shareQuote(165,linked,agent,{quoteId:businessQuote.body.quote.id})).status).toBe(409);
  await q("UPDATE business_members SET status='inactive' WHERE business_id=4 AND member_id=$1",[agent]);
  expect((await shareQuote(165,linked,agent,{quoteId:draft.id})).status).toBe(403);
  await q("UPDATE business_members SET status='active' WHERE business_id=4 AND member_id=$1",[agent]);
  expect(await quoteCounts()).toEqual(approvedBase);
  const concurrentQuote=await Promise.all([shareQuote(166),shareQuote(166)]);
  expect(concurrentQuote.map(r=>r.status).sort()).toEqual([200,201]);
  expect((await quoteCounts()).helpers).toBe(approvedBase.helpers+1);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  expect((await shareQuote(167)).status).toBe(201);
  expect((await scheduledBody(167))[0].content_encrypted).toBeNull();
  // The OFF compatibility path keeps its historical permissive replay.
  expect((await shareQuote(167,personal,helper,{preface:'Different legacy text'})).status).toBe(200);


  checkpoint('manual POP share');
  // Actual manual proof submission is unverified evidence, never a
  // platform receipt/settlement. Fixture-only manual confirm below exposes
  // the separate existing false-success on an expired payment request.
  const popController=require('../controllers/chatProofOfPaymentController');
  const [payRequest,expiredRequest,wrongRequest,closedRequest,foreignRequester]=[171,172,173,174,175].map(id);
  await q(`INSERT INTO chat_payment_requests(id,conversation_id,business_id,helper_id,quote_kind,quote_id,amount_cents,currency,status,requested_by,expires_at)
    VALUES($1,$2,4,$3,'business',$4,2650,'HTG','open',$5,NOW()+INTERVAL '1 day'),
    ($6,$2,4,$3,'business',$4,2650,'HTG','open',$5,NOW()-INTERVAL '1 day'),
    ($7,$2,5,$3,NULL,NULL,2650,'HTG','open',$5,NOW()+INTERVAL '1 day'),
    ($8,$2,4,$3,'business',$4,2650,'HTG','paid',$5,NOW()+INTERVAL '1 day'),
    ($9,$2,4,$3,'business',$4,2650,'HTG','open',$10,NOW()+INTERVAL '1 day')`,
    [payRequest,linked,agent,businessQuote.body.quote.id,owner,expiredRequest,wrongRequest,closedRequest,foreignRequester,stranger]);
  const popInsert=primary.insertMessage,popVerify=primary.verifyExistingPrimaryReplayShadow;
  let popEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);
   return popInsert(client,spec,t,values,{stage:true,env:popEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>popVerify(client,row,env));
  async function sharePop(request,conv=personal,user=customer,extra={},file=null){
   const res=response();let err;
   await popController.sharePop({user:user?{id:user,first_name:'Synthetic',last_name:'Submitter'}:undefined,
    body:{conversationId:conv,clientRequestId:request==null?null:id(request),amount_cents:2650,currency:conv===linked?'HTG':'USD',
     payment_method:'Synthetic bank transfer',transaction_id:'fixture-reference',notes:'Unverified evidence only',paid_on:'2029-01-01',...extra},
    file,headers:{},get:()=>undefined},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  const popCounts=async()=>({...await count(),pops:(await q('SELECT count(*)::int n FROM chat_proof_of_payments')).rows[0].n});
  const payState=async()=>(await q('SELECT id,status,paid_pop_id,paid_at,credit_txn_id,refunded_amount_cents FROM chat_payment_requests ORDER BY id')).rows;
  const quotePayState=async()=>(await q('SELECT id,amount_paid_cents,payment_status,last_payment_method,last_payment_at,last_credit_txn_id FROM business_quotes ORDER BY id')).rows;
  const paymentBase=await payState(),quotePaymentBase=await quotePayState();
  const popAt=writes.length;
  const popShared=await sharePop(176,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id,bookingRequestId:bookingCreated.body.booking.id});
  expect(popShared.status).toBe(201);
  expect(popShared.body.pop).toMatchObject({status:'submitted',currency:'USD',amount_cents:2650,has_attachment:false,credit_refundable:false,
   quote_kind:'helper',quote_id:helperQuote.body.quote.id,booking_request_id:bookingCreated.body.booking.id});
  const {rows:[popDomain]}=await q('SELECT * FROM chat_proof_of_payments WHERE id=$1',[popShared.body.pop.id]);
  expect(popDomain).toMatchObject({conversation_id:personal,submitted_by:customer,helper_id:helper,status:'submitted',message_id:popShared.body.message.id,credit_txn_id:null,confirmed_by:null});
  const [popPrimary]=await scheduledBody(176);
  expect(popPrimary).toMatchObject({id:popDomain.message_id,conversation_id:personal,sender_id:customer,encryption_version:2});
  expect(primary.decrypt(popPrimary,env)).toBe(popPrimary.content);expect(popPrimary.content).toContain(popShared.body.marker);
  const {rows:popIntents}=await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[popPrimary.id]);
  expect(popIntents).toEqual([{recipient_id:helper,payload:expect.objectContaining({body:popPrimary.content,messageId:popPrimary.id})}]);
  const popWrites=writes.slice(popAt);
  expect(popWrites.filter(r=>/INSERT INTO chat_proof_of_payments|UPDATE chat_proof_of_payments|INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox/i.test(r.sql))).toHaveLength(5);
  expect(new Set(popWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  const popBase=await popCounts(),popFanout=socket.broadcastToConversation.mock.calls.length;
  expect((await sharePop(176,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id,bookingRequestId:bookingCreated.body.booking.id})).status).toBe(200);
  expect((await sharePop(176,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id,bookingRequestId:bookingCreated.body.booking.id,notes:'Different details'})).status).toBe(409);
  expect((await sharePop(176,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id,bookingRequestId:bookingCreated.body.booking.id,transaction_id:'different'})).status).toBe(409);
  expect((await sharePop(176,linked,customer)).status).toBe(409);
  expect((await sharePop(177,personal,stranger)).status).toBe(403);
  expect((await sharePop(177,personal,null,{token:'not-an-authenticated-session'})).status).toBe(401);
  expect((await sharePop(177,personal,customer,{businessId:4})).status).toBe(403);
  expect((await sharePop(177,personal,customer,{helperId:stranger})).status).toBe(403);
  expect((await sharePop(177,personal,customer,{quoteKind:'business',quoteId:businessQuote.body.quote.id})).status).toBe(409);
  expect((await sharePop(177,personal,customer,{bookingRequestId:businessCustomerBooking.body.booking.id})).status).toBe(403);
  expect((await sharePop(177,personal,customer,{payment_method:'OxSteEd_CrEdIt'})).status).toBe(400);
  expect((await sharePop(177,personal,customer,{status:'confirmed'})).status).toBe(400);
  expect((await sharePop(177,personal,customer,{credit_txn_id:'fake'})).status).toBe(400);
  expect((await sharePop(177,personal,customer,{currency:'USDevil'})).status).toBe(400);

  expect((await sharePop(177,personal,customer,{preface:'[pop:fake|confirmed]'})).status).toBe(400);
  expect((await sharePop(177,personal,customer,{attachment_key:'chat-pop/c-'+personal+'/fake.pdf'})).status).toBe(503);
  expect((await sharePop(177,personal,customer,{attachment_key:'chat-pop/c-'+foreign+'/fake.pdf'})).status).toBe(503);
  expect((await sharePop(177,personal,customer,{}, {mimetype:'application/pdf'})).status).toBe(503);
  expect(await popCounts()).toEqual(popBase);expect(socket.broadcastToConversation.mock.calls.length).toBe(popFanout);
  expect(require('../utils/storage').uploadFile).not.toHaveBeenCalled();
  expect(require('../utils/storage').deleteFile).not.toHaveBeenCalled();
  await q('UPDATE chat_proof_of_payments SET message_id=$1 WHERE id=$2',[quotePrimary.id,popDomain.id]);
  expect((await sharePop(176,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id,bookingRequestId:bookingCreated.body.booking.id})).status).toBe(409);
  await q('UPDATE chat_proof_of_payments SET message_id=$1 WHERE id=$2',[popPrimary.id,popDomain.id]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',popPrimary.id]);
  expect((await sharePop(176,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id,bookingRequestId:bookingCreated.body.booking.id})).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[popPrimary.content_encrypted,popPrimary.id]);
  popEnv={};expect((await sharePop(177)).status).toBe(503);popEnv=env;
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_pop_original_deny CHECK(false) NOT VALID');
  expect((await sharePop(177)).status).toBe(500);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_pop_original_deny');
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_pop_shadow_deny CHECK(false) NOT VALID');
  expect((await sharePop(177)).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_pop_shadow_deny');
  await q('ALTER TABLE chat_proof_of_payments ADD CONSTRAINT fixture_pop_link_deny CHECK(message_id IS NULL) NOT VALID');
  expect((await sharePop(177)).status).toBe(500);
  await q('ALTER TABLE chat_proof_of_payments DROP CONSTRAINT fixture_pop_link_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_pop_intent_deny CHECK(false) NOT VALID');
  expect((await sharePop(177)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_pop_intent_deny');
  const popLock=await ownerPool.connect();
  try{
   await popLock.query('BEGIN');await popLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
   expect((await sharePop(177)).status).toBe(500);
  }finally{await popLock.query('ROLLBACK');popLock.release();}
  expect(await popCounts()).toEqual(popBase);
  const linkedPop=await sharePop(178,linked,customer,{paymentRequestId:payRequest});
  expect(linkedPop.status).toBe(201);
  expect(linkedPop.body.pop).toMatchObject({status:'submitted',currency:'HTG',amount_cents:2650,payment_request_id:payRequest,
   quote_kind:'business',quote_id:businessQuote.body.quote.id,credit_refundable:false});
  expect(linkedPop.body.message.content).toContain('HTG 26.50');
  expect((await sharePop(178,linked,customer,{paymentRequestId:payRequest})).status).toBe(200);
  expect((await sharePop(179,linked,owner,{paymentRequestId:payRequest})).status).toBe(403);
  expect((await sharePop(179,linked,agent,{paymentRequestId:payRequest})).status).toBe(403);
  expect((await sharePop(179,linked,customer,{paymentRequestId:payRequest,amount_cents:2651})).status).toBe(409);
  expect((await sharePop(179,linked,customer,{paymentRequestId:payRequest,currency:'USD'})).status).toBe(409);
  expect((await sharePop(179,linked,customer,{paymentRequestId:payRequest,quoteKind:'business',quoteId:draft.id})).status).toBe(409);
  expect((await sharePop(179,linked,customer,{paymentRequestId:expiredRequest})).status).toBe(410);
  expect((await sharePop(179,linked,customer,{paymentRequestId:closedRequest})).status).toBe(409);
  expect((await sharePop(179,linked,customer,{paymentRequestId:wrongRequest})).status).toBe(403);
  expect((await sharePop(179,linked,customer,{paymentRequestId:foreignRequester})).status).toBe(403);
  expect((await sharePop(179,personal,customer,{paymentRequestId:payRequest})).status).toBe(403);
  await q("UPDATE business_members SET status='inactive' WHERE business_id=4 AND member_id=$1",[agent]);
  expect((await sharePop(179,linked,customer,{paymentRequestId:payRequest})).status).toBe(403);
  await q("UPDATE business_members SET status='active' WHERE business_id=4 AND member_id=$1",[agent]);
  await q('UPDATE users SET is_active=false WHERE id=$1',[owner]);
  expect((await sharePop(179,linked,customer,{paymentRequestId:payRequest})).status).toBe(403);
  await q('UPDATE users SET is_active=true WHERE id=$1',[owner]);
  // Unlinked manual evidence remains available to the legitimate provider,
  // but is never attributed as a confirmed or Credit-ledger receipt.
  const providerPop=await sharePop(179,personal,helper);
  expect(providerPop.status).toBe(201);
  expect(providerPop.body.pop).toMatchObject({status:'submitted',credit_refundable:false,payment_request_id:null});

  const concurrentPop=await Promise.all([sharePop(180),sharePop(180)]);
  expect(concurrentPop.map(r=>r.status).sort()).toEqual([200,201]);
  expect((await popCounts()).pops).toBe(popBase.pops+3);
  expect(await payState()).toEqual(paymentBase);expect(await quotePayState()).toEqual(quotePaymentBase);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  const legacyPop=await sharePop(181,linked,customer,{paymentRequestId:expiredRequest});
  expect(legacyPop.status).toBe(201);
  expect((await scheduledBody(181))[0].content_encrypted).toBeNull();
  // Explicit legacy behavior bug reproducer, synthetic isolated DB only:
  // even though closePaymentRequestAsPaid returns null on expired request,
  // confirmPop returns confirmed. No actual payment or provider.
  const confirmation=response();let confirmErr;
  await popController.confirmPop({user:{id:owner,first_name:'Synthetic',last_name:'Provider'},params:{id:legacyPop.body.pop.id},body:{action:'confirm'},headers:{}},confirmation,e=>confirmErr=e);
  expect(confirmErr).toBeUndefined();expect(confirmation.statusCode).toBe(200);
  expect(confirmation.body.pop.status).toBe('confirmed');
  expect(await payState()).toEqual(paymentBase);expect(await quotePayState()).toEqual(quotePaymentBase);


  checkpoint('manual POP confirmation');
  // Actual stage-only confirmation. No provider activity: the existing
  // manual close helper changes the request record, never a Credit ledger.
  const confirmationInsert=primary.insertMessage,confirmationVerify=primary.verifyExistingPrimaryReplayShadow;
  let confirmationEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);
   return confirmationInsert(client,spec,t,values,{stage:true,env:confirmationEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>confirmationVerify(client,row,env));
  async function confirmProof(popId,user=owner,action='confirm',extra={},isImpersonated=false){
   const res=response();let err;
   await popController.confirmPop({user:user?{id:user,first_name:'Synthetic',last_name:'Provider'}:undefined,
    params:{id:popId},body:{action,...extra},headers:{},isImpersonated},res,e=>err=e);
   return {status:err?.statusCode||err?.status||(err?500:res.statusCode),body:res.body,code:err?.code};
  }
  const proofId=linkedPop.body.pop.id;
  const originalStatus=async idValue=>(await q('SELECT * FROM chat_proof_of_payments WHERE id=$1',[idValue])).rows[0];
  const originalProof=await originalStatus(proofId);
  const confirmationBase=await popCounts(),confirmFanout=socket.broadcastToConversation.mock.calls.length;
  expect((await confirmProof(proofId,customer)).status).toBe(403);
  expect((await confirmProof(proofId,agent)).status).toBe(403); // no reviewed finance-confirm grant
  expect((await confirmProof(proofId,stranger)).status).toBe(403);
  expect((await confirmProof(proofId,null)).status).toBe(401);
  expect((await confirmProof(proofId,owner,'confirm',{},true)).status).toBe(403);
  expect((await confirmProof(providerPop.body.pop.id,helper)).status).toBe(403); // cannot self-confirm
  expect((await confirmProof(popShared.body.pop.id,helper)).code).toBe('manual_proof_request_required');
  expect(await originalStatus(proofId)).toEqual(originalProof);
  expect(await payState()).toEqual(paymentBase);
  expect(await popCounts()).toEqual(confirmationBase);
  // Current request expiry/status/payee/currency/amount drift must not
  // turn the evidence into a confirmed record.
  await q("UPDATE chat_payment_requests SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[payRequest]);
  expect((await confirmProof(proofId)).code).toBe('payment_request_expired');
  await q("UPDATE chat_payment_requests SET expires_at=NOW()+INTERVAL '1 day' WHERE id=$1",[payRequest]);
  await q("UPDATE chat_payment_requests SET status='paid' WHERE id=$1",[payRequest]);
  expect((await confirmProof(proofId)).code).toBe('invalid_status');
  await q("UPDATE chat_payment_requests SET status='open' WHERE id=$1",[payRequest]);
  await q("UPDATE chat_payment_requests SET currency='USD' WHERE id=$1",[payRequest]);
  expect((await confirmProof(proofId)).code).toBe('payment_request_changed');
  await q("UPDATE chat_payment_requests SET currency='HTG',amount_cents=2651 WHERE id=$1",[payRequest]);
  expect((await confirmProof(proofId)).code).toBe('payment_request_changed');
  await q("UPDATE chat_payment_requests SET amount_cents=2650,helper_id=$2 WHERE id=$1",[payRequest,stranger]);
  expect((await confirmProof(proofId)).code).toBe('payment_request_changed');
  await q("UPDATE chat_payment_requests SET helper_id=$2 WHERE id=$1",[payRequest,agent]);
  await q("UPDATE business_members SET status='inactive' WHERE business_id=4 AND member_id=$1",[agent]);
  expect((await confirmProof(proofId)).status).toBe(403);
  await q("UPDATE business_members SET status='active' WHERE business_id=4 AND member_id=$1",[agent]);
  await q("UPDATE business_quotes SET amount_paid_cents=1 WHERE id=$1",[businessQuote.body.quote.id]);
  expect((await confirmProof(proofId)).code).toBe('quote_amount_mismatch');
  await q("UPDATE business_quotes SET amount_paid_cents=0,status='expired' WHERE id=$1",[businessQuote.body.quote.id]);
  expect((await confirmProof(proofId)).code).toBe('quote_locked');
  await q("UPDATE business_quotes SET status='sent' WHERE id=$1",[businessQuote.body.quote.id]);
  await q("UPDATE business_quotes SET valid_until=CURRENT_DATE-2 WHERE id=$1",[businessQuote.body.quote.id]);
  expect((await confirmProof(proofId)).code).toBe('quote_locked');
  await q("UPDATE business_quotes SET valid_until=NULL WHERE id=$1",[businessQuote.body.quote.id]);

  await q("UPDATE business_operating_policies SET version=8 WHERE business_id=4");
  expect((await confirmProof(proofId)).code).toBe('quote_approval_required');
  await q("UPDATE business_operating_policies SET version=7 WHERE business_id=4");
  const [linkedOriginal]=await scheduledBody(178);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',linkedOriginal.id]);
  expect((await confirmProof(proofId)).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[linkedOriginal.content_encrypted,linkedOriginal.id]);
  await q('UPDATE chat_proof_of_payments SET message_id=$1 WHERE id=$2',[quotePrimary.id,proofId]);
  expect((await confirmProof(proofId)).status).toBe(409);
  await q('UPDATE chat_proof_of_payments SET message_id=$1 WHERE id=$2',[linkedOriginal.id,proofId]);
  // Actual close helper returns zero rows: trigger cancels the UPDATE.
  // Both the submitted proof and request remain unchanged, no status artifact.
  await q(`CREATE FUNCTION fixture_pop_no_close() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
    CREATE TRIGGER fixture_pop_no_close BEFORE UPDATE ON chat_payment_requests FOR EACH ROW WHEN (NEW.status='paid') EXECUTE FUNCTION fixture_pop_no_close()`);
  expect((await confirmProof(proofId)).code).toBe('payment_request_changed');
  await q('DROP TRIGGER fixture_pop_no_close ON chat_payment_requests; DROP FUNCTION fixture_pop_no_close()');
  await q(`CREATE FUNCTION fixture_pop_wrong_close() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.paid_pop_id=gen_random_uuid(); RETURN NEW; END $$;
    CREATE TRIGGER fixture_pop_wrong_close BEFORE UPDATE ON chat_payment_requests FOR EACH ROW WHEN (NEW.status='paid') EXECUTE FUNCTION fixture_pop_wrong_close()`);
  expect((await confirmProof(proofId)).code).toBe('payment_request_changed');
  await q('DROP TRIGGER fixture_pop_wrong_close ON chat_payment_requests; DROP FUNCTION fixture_pop_wrong_close()');

  // A real failure after the request close must roll that close back.
  await q("ALTER TABLE chat_proof_of_payments ADD CONSTRAINT fixture_pop_no_confirm CHECK(status<>'confirmed') NOT VALID");
  expect((await confirmProof(proofId)).status).toBe(500);
  await q('ALTER TABLE chat_proof_of_payments DROP CONSTRAINT fixture_pop_no_confirm');
  confirmationEnv={};expect((await confirmProof(proofId)).status).toBe(503);confirmationEnv=env;
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_confirm_original_deny CHECK(false) NOT VALID');
  expect((await confirmProof(proofId)).status).toBe(500);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_confirm_original_deny');
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_confirm_shadow_deny CHECK(false) NOT VALID');
  expect((await confirmProof(proofId)).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_confirm_shadow_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_confirm_intent_deny CHECK(false) NOT VALID');
  expect((await confirmProof(proofId)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_confirm_intent_deny');
  const confirmLock=await ownerPool.connect();
  try{
   await confirmLock.query('BEGIN');await confirmLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[customer]);
   expect((await confirmProof(proofId)).status).toBe(500);
  }finally{await confirmLock.query('ROLLBACK');confirmLock.release();}
  expect(await originalStatus(proofId)).toEqual(originalProof);
  expect(await payState()).toEqual(paymentBase);expect(await quotePayState()).toEqual(quotePaymentBase);
  expect(await popCounts()).toEqual(confirmationBase);expect(socket.broadcastToConversation.mock.calls.length).toBe(confirmFanout);
  const confirmAt=writes.length;
  const simultaneousConfirm=await Promise.all([confirmProof(proofId),confirmProof(proofId)]);
  expect(simultaneousConfirm.map(r=>r.status).sort()).toEqual([200,409]);
  const confirmed=simultaneousConfirm.find(r=>r.status===200);
  expect(confirmed.body.pop).toMatchObject({id:proofId,status:'confirmed',credit_refundable:false});
  const confirmedProof=await originalStatus(proofId);
  expect(confirmedProof).toMatchObject({status:'confirmed',confirmed_by:owner,credit_txn_id:null,message_id:originalProof.message_id});
  const paidRequest=(await payState()).find(r=>r.id===payRequest);
  expect(paidRequest).toMatchObject({status:'paid',paid_pop_id:proofId,credit_txn_id:null});
  expect(paidRequest.paid_at).not.toBeNull();
  const statusMarker='[pop:'+proofId+'|confirmed|';
  const {rows:[statusMessage]}=await q(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m
    JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.conversation_id=$1 AND m.content LIKE $2`,[linked,'%'+statusMarker+'%']);
  expect(statusMessage).toMatchObject({sender_id:owner,encryption_version:2,client_message_id:null});
  expect(primary.decrypt(statusMessage,env)).toBe(statusMessage.content);
  const {rows:statusIntents}=await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1 ORDER BY recipient_id',[statusMessage.id]);
  expect(statusIntents.map(x=>x.recipient_id)).toEqual([customer,agent].sort());
  expect(statusIntents.every(x=>x.payload.body===statusMessage.content)).toBe(true);
  const confirmWrites=writes.slice(confirmAt).filter(r=>!/^(?:INSERT INTO business_messages|UPDATE business_conversations|UPDATE business_messages)\b/i.test(r.sql.trim()));
  expect(confirmWrites.filter(r=>/UPDATE chat_payment_requests|UPDATE chat_proof_of_payments|INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox/i.test(r.sql))).toHaveLength(6);
  expect(new Set(confirmWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  const confirmedCounts=await popCounts();
  expect((await confirmProof(proofId)).code).toBe('invalid_status');
  expect(await popCounts()).toEqual(confirmedCounts);expect(await quotePayState()).toEqual(quotePaymentBase);
  // Separate direct helper proof with actual scoped booking context,
  // rejection keeps that request fully unchanged.
  const rejectRequest=id(185);
  await q("INSERT INTO chat_payment_requests(id,conversation_id,helper_id,quote_kind,quote_id,amount_cents,currency,requested_by,expires_at) VALUES($1,$2,$3,'helper',$4,2650,'USD',$3,NOW()+INTERVAL '1 day')",[rejectRequest,personal,helper,helperQuote.body.quote.id]);
  const rejectPop=await sharePop(186,personal,customer,{paymentRequestId:rejectRequest,bookingRequestId:bookingCreated.body.booking.id});
  expect(rejectPop.status).toBe(201);
  const beforeRejectPay=await payState();
  await q("UPDATE booking_requests SET status='cancelled' WHERE id=$1",[bookingCreated.body.booking.id]);
  expect((await confirmProof(rejectPop.body.pop.id,helper)).code).toBe('booking_scope_mismatch');
  await q("UPDATE booking_requests SET status='pending' WHERE id=$1",[bookingCreated.body.booking.id]);
  const rejected=await confirmProof(rejectPop.body.pop.id,helper,'reject',{reason:'Fixture evidence unreadable'});
  expect(rejected.status).toBe(200);expect(rejected.body.pop.status).toBe('rejected');
  expect(await payState()).toEqual(beforeRejectPay);
  expect((await confirmProof(rejectPop.body.pop.id,helper,'reject')).code).toBe('invalid_status');
  // Two distinct existing pending proofs compete for the same direct
  // request after the first rejection. Only one closes it; the losing
  // proof remains submitted (not falsely confirmed).
  const retryProofA=await sharePop(187,personal,customer,{paymentRequestId:rejectRequest,bookingRequestId:bookingCreated.body.booking.id});
  const retryProofB=await sharePop(188,personal,customer,{paymentRequestId:rejectRequest,bookingRequestId:bookingCreated.body.booking.id,transaction_id:'second-claim'});
  expect(retryProofA.status).toBe(201);expect(retryProofB.status).toBe(201);
  const beforeDirectConfirm=await popCounts();
  const competingResults=await Promise.all([confirmProof(retryProofA.body.pop.id,helper),confirmProof(retryProofB.body.pop.id,helper)]);
  expect(competingResults.map(r=>r.status).sort()).toEqual([200,409]);
  const winner=competingResults.find(r=>r.status===200).body.pop.id;
  const loser=[retryProofA.body.pop.id,retryProofB.body.pop.id].find(id=>id!==winner);
  expect((await originalStatus(winner)).status).toBe('confirmed');
  expect((await originalStatus(loser)).status).toBe('submitted');
  expect((await payState()).find(r=>r.id===rejectRequest)).toMatchObject({status:'paid',paid_pop_id:winner,credit_txn_id:null});
  expect((await popCounts()).messages).toBe(beforeDirectConfirm.messages+1);
  expect((await popCounts()).envelopes).toBe(beforeDirectConfirm.envelopes+1);
  expect((await popCounts()).intents).toBe(beforeDirectConfirm.intents+1);
  expect((await q('SELECT status FROM booking_requests WHERE id=$1',[bookingCreated.body.booking.id])).rows[0].status).toBe('pending');
  expect((await q('SELECT amount_paid_cents,payment_status,last_credit_txn_id FROM helper_quotes WHERE id=$1',[helperQuote.body.quote.id])).rows[0]).toEqual({amount_paid_cents:0,payment_status:null,last_credit_txn_id:null});

  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;


  checkpoint('support followup');
  // Actual legacy support initiation success supplies provenance to the
  // separately staged followup. The initial parent remains outside its
  // message transaction; no broad intake/fallback proof is claimed.
  const support=require('../controllers/supportChatController');
  const [supportAdmin,superGrantor,adminGrantor]=[191,192,193].map(id);
  await q("INSERT INTO users(id,first_name,last_name,role) VALUES($1,'Synthetic','Support','admin'),($2,'Synthetic','Super','super_admin'),($3,'Synthetic','Grantor','admin')",[supportAdmin,superGrantor,adminGrantor]);
  const {rows:[supportGrant]}=await q("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at) VALUES($1,$2,'[\"manage_support\"]',NOW()+INTERVAL '1 day') RETURNING id",[superGrantor,supportAdmin]);
  socket.getSocketCount.mockResolvedValue(1);
  socket.isOnline.mockImplementation(user=>user===supportAdmin);
  const supportInsert=primary.insertMessage,supportVerify=primary.verifyExistingPrimaryReplayShadow;
  let supportEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(['supportKeyedId','supportKeyedBody']).toContain(spec);expect(t).toBe(true);
   return supportInsert(client,spec,t,values,{stage:true,env:supportEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  const openedSupport=response();
  await support.initiateSupportChat({user:{id:customer},body:{visitorName:'Synthetic customer',visitorEmail:'fixture@example.invalid',
    message:'Fixture support opening',clientRequestId:id(194)},headers:{},get:()=>undefined},openedSupport);
  expect(openedSupport.statusCode).toBe(201);
  const supportConv=openedSupport.body.conversationId;
  expect(openedSupport.body.routedTo).toBe('live_admin');
  const {rows:[supportParent]}=await q('SELECT * FROM conversations WHERE id=$1',[supportConv]);
  expect(supportParent).toMatchObject({customer_id:customer,helper_id:supportAdmin,support_client_request_id:id(194),business_id:null,job_id:null,status:'active'});
  const [supportOpening]=await scheduledBody(194);
  expect(primary.decrypt(supportOpening,env)).toBe('Fixture support opening');
  async function followSupport(request,conv=supportConv,user=customer,body='Synthetic support followup',isImpersonated=false){
   const res=response();
   await support.sendSupportMessage({user:user?{id:user}:undefined,body:{conversationId:conv,message:body,clientRequestId:request==null?null:id(request)},headers:{},get:()=>undefined,isImpersonated},res);
   return {status:res.statusCode,body:res.body};
  }
  const supportAt=writes.length;
  const follow=await followSupport(195);
  expect(follow.status).toBe(201);
  const [supportPrimary]=await scheduledBody(195);
  expect(supportPrimary).toMatchObject({id:follow.body.messageId,conversation_id:supportConv,sender_id:customer,encryption_version:2});
  expect(primary.decrypt(supportPrimary,env)).toBe('Synthetic support followup');
  const {rows:supportIntent}=await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[supportPrimary.id]);
  expect(supportIntent).toEqual([{recipient_id:supportAdmin,payload:expect.objectContaining({body:'Synthetic support followup',senderName:'OxSteed customer'})}]);
  const followWrites=writes.slice(supportAt);
  expect(followWrites.filter(r=>/INSERT INTO messages|INSERT INTO message_content_envelopes|INSERT INTO message_notification_outbox/i.test(r.sql))).toHaveLength(3);
  expect(new Set(followWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  const supportBase=await count(),supportFanout=socket.broadcastToConversation.mock.calls.length;
  expect((await followSupport(195)).status).toBe(200);
  expect((await followSupport(195,supportConv,customer,'Changed support body')).status).toBe(409);
  expect((await followSupport(195,supportConv,supportAdmin)).status).toBe(409);
  expect((await followSupport(194)).status).toBe(409);
  expect((await followSupport(196,personal,customer)).status).toBe(403); // not support
  expect((await followSupport(196,linked,customer)).status).toBe(403);
  expect((await followSupport(196,supportConv,stranger)).status).toBe(403);
  expect((await followSupport(196,supportConv,null)).status).toBe(401);
  expect((await followSupport(196,supportConv,customer,'Fixture',true)).status).toBe(403);
  expect((await followSupport(null)).status).toBe(400);
  await q("UPDATE conversations SET status='archived' WHERE id=$1",[supportConv]);
  expect((await followSupport(196)).status).toBe(403);
  await q("UPDATE conversations SET status='active' WHERE id=$1",[supportConv]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',supportOpening.id]);
  expect((await followSupport(196)).status).toBe(403);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[supportOpening.content_encrypted,supportOpening.id]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',supportPrimary.id]);
  expect((await followSupport(195)).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[supportPrimary.content_encrypted,supportPrimary.id]);
  await q("UPDATE users SET role='helper' WHERE id=$1",[supportAdmin]);
  expect((await followSupport(196)).status).toBe(403);
  await q("UPDATE users SET role='admin' WHERE id=$1",[supportAdmin]);
  const {rows:[region]}=await q("INSERT INTO admin_regions(name,boundary_definition,created_by) VALUES('Fixture region','{}',$1) RETURNING id",[superGrantor]);
  await q('UPDATE admin_permission_grants SET region_id=$1 WHERE id=$2',[region.id,supportGrant.id]);
  expect((await followSupport(196)).status).toBe(403);
  await q("UPDATE admin_permission_grants SET region_id=NULL,expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[supportGrant.id]);
  expect((await followSupport(196)).status).toBe(403);
  await q("UPDATE admin_permission_grants SET expires_at=NOW()+INTERVAL '1 day' WHERE id=$1",[supportGrant.id]);
  const supportLock=await ownerPool.connect();
  try{
   await supportLock.query('BEGIN');await supportLock.query('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[supportGrant.id]);
   expect((await followSupport(196)).status).toBe(503);
  }finally{await supportLock.query('ROLLBACK');supportLock.release();}
  expect(await count()).toEqual(supportBase);
  expect(socket.broadcastToConversation.mock.calls.length).toBe(supportFanout);
  supportEnv={};expect((await followSupport(196)).status).toBe(503);supportEnv=env;
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_support_shadow_deny CHECK(false) NOT VALID');
  expect((await followSupport(196)).status).toBe(500);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_support_shadow_deny');
  await q('ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_support_intent_deny CHECK(false) NOT VALID');
  expect((await followSupport(196)).status).toBe(500);
  await q('ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_support_intent_deny');
  expect(await count()).toEqual(supportBase);
  // Genuine delegated authority: direct grant to the delegator plus live
  // support delegation. Revoking the parent grant denies both actors.
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[supportGrant.id]);
  const {rows:[parentGrant]}=await q("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at) VALUES($1,$2,'[\"manage_support\"]',NOW()+INTERVAL '1 day') RETURNING id",[superGrantor,adminGrantor]);
  const {rows:[delegated]}=await q("INSERT INTO delegation_grants(grantor_admin_id,grantee_admin_id,scopes,expires_at) VALUES($1,$2,ARRAY['manage_support'],NOW()+INTERVAL '1 day') RETURNING id",[adminGrantor,supportAdmin]);
  const delegatedReply=await followSupport(197,supportConv,supportAdmin,'Synthetic authorized support reply');
  expect(delegatedReply.status).toBe(201);
  const [delegatedPrimary]=await scheduledBody(197);
  expect((await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[delegatedPrimary.id])).rows).toEqual([{recipient_id:customer,payload:expect.objectContaining({body:'Synthetic authorized support reply',senderName:'OxSteed support'})}]);
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[parentGrant.id]);
  expect((await followSupport(198)).status).toBe(403);
  expect((await followSupport(198,supportConv,supportAdmin)).status).toBe(403);
  await q('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[parentGrant.id]);
  await q("UPDATE delegation_grants SET status='revoked',revoked_at=NOW() WHERE id=$1",[delegated.id]);
  expect((await followSupport(198)).status).toBe(403);
  await q("UPDATE delegation_grants SET status='active',revoked_at=NULL WHERE id=$1",[delegated.id]);
  const simultaneousSupport=await Promise.all([followSupport(198),followSupport(198)]);
  expect(simultaneousSupport.map(r=>r.status).sort()).toEqual([200,201]);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  // Preserve and explicitly reproduce historical ordinary-thread admission
  // while the stage is OFF; this is a known activation blocker, not a claim.
  expect((await followSupport(199,personal,customer)).status).toBe(201);
  expect((await scheduledBody(199))[0].content_encrypted).toBeNull();


  checkpoint('away reply');
  // Actual direct send -> postcommit automatic away reply. The synthetic
  // flag covers actual preference writers as well as the discrete reply.
  const notifySettings=require('../services/msgNotifyService'),notifyDb=require('../db');
  const replyInsert=primary.insertMessage,replyVerify=primary.verifyExistingPrimaryReplayShadow;
  let replyEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(['messageFull','awayFull']).toContain(spec);expect(t).toBe(true);
   return replyInsert(client,spec,t,values,{stage:true,env:spec==='awayFull'?replyEnv:env});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>replyVerify(client,row,env));
  const replyCounts=async()=>({...await count(),awayLogs:(await q('SELECT count(*)::int n FROM msg_notify_away_reply_log')).rows[0].n});
  const replyCall=(triggerId,extra={})=>notifySettings.maybeSendAwayAutoReply({conversationId:personal,senderId:customer,customerId:customer,helperId:helper,triggerMessageId:triggerId,...extra});
  const awayBase=await replyCounts();
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:false,message:''});
  const idleSend=await invoke('direct',{user:customer,conv:personal,request:id(201),content:'Fixture before away'});
  expect(idleSend.statusCode).toBe(201);
  const [oldTrigger]=await scheduledBody(201);
  expect((await replyCounts()).awayLogs).toBe(awayBase.awayLogs);
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:true,message:'Fixture current away reply'});
  expect(await replyCall(oldTrigger.id)).toBeNull(); // pre-opt-in trigger
  const awayAt=writes.length,awayBefore=await replyCounts();
  const genuineTrigger=await invoke('direct',{user:customer,conv:personal,request:id(202),content:'Fixture genuine inbound'});
  expect(genuineTrigger.statusCode).toBe(201);
  const [awayTrigger]=await scheduledBody(202);
  const {rows:[awayLog]}=await q('SELECT * FROM msg_notify_away_reply_log WHERE conversation_id=$1 AND sender_user_id=$2',[personal,helper]);
  expect(awayLog).toMatchObject({conversation_id:personal,sender_user_id:helper,recipient_user_id:customer});
  expect(awayLog.period_key).toMatch(/^away:/);
  const {rows:[awayPrimary]}=await q('SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.id=$1',[awayLog.message_id]);
  expect(awayPrimary).toMatchObject({conversation_id:personal,sender_id:helper,content:'Fixture current away reply',encryption_version:2});
  expect(primary.decrypt(awayPrimary,env)).toBe(awayPrimary.content);
  expect((await q('SELECT count(*)::int n FROM message_notification_outbox WHERE message_id=$1',[awayPrimary.id])).rows[0].n).toBe(0);
  const awayAfter=await replyCounts();
  expect(awayAfter).toEqual({...awayBefore,messages:awayBefore.messages+2,envelopes:awayBefore.envelopes+2,intents:awayBefore.intents+1,awayLogs:awayBefore.awayLogs+1});
  const ownAwayTransaction=writes.slice(awayAt);
  const logWrite=ownAwayTransaction.find(r=>/INSERT INTO msg_notify_away_reply_log/i.test(r.sql));
  const replyWrites=ownAwayTransaction.filter(r=>r.pid===logWrite.pid&&r.xid===logWrite.xid);
  expect(replyWrites.filter(r=>/INSERT INTO msg_notify_away_reply_log|INSERT INTO messages|INSERT INTO message_content_envelopes|UPDATE msg_notify_away_reply_log/i.test(r.sql))).toHaveLength(4);
  expect(replyWrites.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(false);
  expect(await replyCall(awayTrigger.id)).toBeNull();
  expect(await replyCall(awayTrigger.id,{helperId:stranger})).toBeNull();
  expect(await replyCall(awayTrigger.id,{conversationId:foreign})).toBeNull();
  expect(await replyCall(awayPrimary.id,{senderId:helper})).toBeNull();
  expect(await replyCall(null)).toBeNull();
  expect((await invoke('direct',{user:customer,conv:personal,request:id(202),content:'Fixture genuine inbound'})).statusCode).toBe(200);
  expect(await replyCounts()).toEqual(awayAfter);
  // Actual staged settings transition retains historical cooldown evidence,
  // and an old trigger is never replayed into the new away period.
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:false,message:''});
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:true,message:'Fixture new period'});
  expect(await replyCall(awayTrigger.id)).toBeNull();
  expect((await replyCounts()).awayLogs).toBe(awayAfter.awayLogs);
  // Keep a current authenticated trigger in another direct thread for
  // explicit rollback/races without the direct postcommit helper firing.
  const freshConv=id(204);
  await q("INSERT INTO conversations(id,customer_id,helper_id,status) VALUES($1,$2,$3,'active')",[freshConv,customer,helper]);
  const rawTriggerId=id(205);
  await require('../utils/transaction').withTransaction(notifyDb,async client=>{
   await replyInsert(client,'messageFull',true,[freshConv,customer,'Fixture committed trigger','text',JSON.stringify([]),JSON.stringify({}),rawTriggerId,null],{stage:true,env});
  },'fixture_committed_away_trigger');
  const [freshTrigger]=await scheduledBody(205);
  const emitFresh=extra=>replyCall(freshTrigger.id,{conversationId:freshConv,...extra});
  const freshBase=await replyCounts();
  await q("UPDATE conversations SET status='blocked' WHERE id=$1",[freshConv]);
  expect(await emitFresh()).toBeNull();
  await q("UPDATE conversations SET status='active' WHERE id=$1",[freshConv]);
  await q('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)',[customer,helper]);
  expect(await emitFresh()).toBeNull();
  await q('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2',[customer,helper]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',freshTrigger.id]);
  expect(await emitFresh()).toBeNull();
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[freshTrigger.content_encrypted,freshTrigger.id]);
  const awaySettingLock=await ownerPool.connect();
  try{
   await awaySettingLock.query('BEGIN');await awaySettingLock.query("UPDATE msg_notify_away_settings SET message='Fixture stale edit' WHERE user_id=$1",[helper]);
   await expect(emitFresh()).rejects.toMatchObject({code:'55P03'});
  }finally{await awaySettingLock.query('ROLLBACK');awaySettingLock.release();}
  const awayUserLock=await ownerPool.connect();
  try{
   await awayUserLock.query('BEGIN');await awayUserLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[helper]);
   await expect(emitFresh()).rejects.toMatchObject({code:'55P03'});
  }finally{await awayUserLock.query('ROLLBACK');awayUserLock.release();}
  replyEnv={};await expect(emitFresh()).rejects.toMatchObject({statusCode:503});replyEnv=env;
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_away_shadow_deny CHECK(false) NOT VALID');
  await expect(emitFresh()).rejects.toMatchObject({code:'23514'});
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_away_shadow_deny');
  await q('ALTER TABLE msg_notify_away_reply_log ADD CONSTRAINT fixture_away_link_deny CHECK(message_id IS NULL) NOT VALID');
  await expect(emitFresh()).rejects.toMatchObject({code:'23514'});
  await q('ALTER TABLE msg_notify_away_reply_log DROP CONSTRAINT fixture_away_link_deny');
  expect(await replyCounts()).toEqual(freshBase);
  const concurrentReplies=await Promise.allSettled([emitFresh(),emitFresh()]);
  expect(concurrentReplies.filter(r=>r.status==='fulfilled'&&r.value).length).toBe(1);
  expect((await replyCounts()).awayLogs).toBe(freshBase.awayLogs+1);
  expect(await emitFresh()).toBeNull();
  const [crossBusinessTrigger]=await scheduledBody(156);
  expect(await replyCall(crossBusinessTrigger.id,{conversationId:linked,helperId:agent})).toBeNull();
  // A failed away artifact must not roll back the genuine inbound send,
  // which committed before best-effort automatic response execution.
  const bestEffortConv=id(209);
  await q("INSERT INTO conversations(id,customer_id,helper_id,status) VALUES($1,$2,$3,'active')",[bestEffortConv,customer,helper]);
  const bestEffortBefore=await replyCounts();
  replyEnv={};
  const stillDelivered=await invoke('direct',{user:customer,conv:bestEffortConv,request:id(210),content:'Fixture inbound survives away failure'});
  expect(stillDelivered.statusCode).toBe(201);replyEnv=env;
  const bestEffortAfter=await replyCounts();
  expect(bestEffortAfter).toEqual({...bestEffortBefore,messages:bestEffortBefore.messages+1,envelopes:bestEffortBefore.envelopes+1,intents:bestEffortBefore.intents+1});
  expect((await invoke('direct',{user:customer,conv:bestEffortConv,request:id(210),content:'Fixture inbound survives away failure'})).statusCode).toBe(200);
  expect(await replyCounts()).toEqual(bestEffortAfter);
  // DND canonical overnight period start, with conservative legacy key.
  const overnight={enabled:true,auto_reply_enabled:true,start_time:'22:00',end_time:'08:00',timezone:'UTC'};
  expect(notifySettings.stageDndPeriod(overnight,new Date('2030-04-20T23:00:00Z'))).toEqual({key:'dnd:2030-04-20',legacyKey:'dnd:2030-04-20'});
  expect(notifySettings.stageDndPeriod(overnight,new Date('2030-04-21T01:00:00Z'))).toEqual({key:'dnd:2030-04-20',legacyKey:'dnd:2030-04-21'});
  expect(notifySettings.stageDndPeriod(overnight,new Date('2030-04-21T22:30:00Z')).key).toBe('dnd:2030-04-21');
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:false,message:''});
  const {rows:[fixtureNow]}=await q('SELECT clock_timestamp() AS now');
  const utcClock=offset=>new Date(new Date(fixtureNow.now).getTime()+offset*60000).toISOString().slice(11,16);
  await notifySettings.upsertDndSchedule(notifyDb,helper,{enabled:true,auto_reply_enabled:true,timezone:'UTC',start_time:utcClock(-10),end_time:utcClock(30),auto_reply_text:'Fixture active DND'});
  expect(await emitFresh()).toBeNull(); // trigger preceded the new DND opt-in
  const dndBefore=await replyCounts();
  expect((await invoke('direct',{user:customer,conv:personal,request:id(206),content:'Fixture current DND input'})).statusCode).toBe(201);
  expect((await replyCounts()).awayLogs).toBe(dndBefore.awayLogs+1);
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:true,message:'Fixture briefly away'});
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:false,message:''});
  const dndCooldown=await replyCounts();
  expect((await invoke('direct',{user:customer,conv:personal,request:id(207),content:'Fixture DND cooldown'})).statusCode).toBe(201);
  expect((await replyCounts()).awayLogs).toBe(dndCooldown.awayLogs);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;
  primary.STAGE_PRIMARY_MESSAGES=false;
  // Original away lane remains unchanged: setup can clear old logs and the
  // old internal call does not need a committed trigger or check shadow.
  await notifySettings.upsertAwaySettings(notifyDb,helper,{away:true,message:'Fixture legacy reply'});
  const legacyAway=await notifySettings.maybeSendAwayAutoReply({conversationId:personal,senderId:customer,customerId:customer,helperId:helper});
  expect(legacyAway.message.content).toBe('Fixture legacy reply');
  expect((await q('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[legacyAway.message.id])).rows[0].n).toBe(0);
  checkpoint('trust actions');
  const trust=require('../controllers/msgTrustController');
  const trustDirect=id(301),trustTeam=id(302),trustArchived=id(303),trustForeign=id(304),trustFail=id(305);
  await q(`INSERT INTO conversations(id,customer_id,helper_id,business_id,status)
    VALUES($1,$6,$7,NULL,'active'),($2,$6,$8,4,'active'),($3,$6,$7,NULL,'archived'),
    ($4,$9,$7,NULL,'active'),($5,$6,$7,NULL,'active')`,
    [trustDirect,trustTeam,trustArchived,trustForeign,trustFail,customer,helper,agent,stranger]);
  const trustCall=async(action,user,conv,extra={})=>{
   const res=response();await trust[action]({user:{id:user},params:{conversationId:conv},...extra},res);return res;
  };
  const trustCounts=async()=>({...await count(),pauses:(await q('SELECT count(*)::int AS n FROM msg_conversation_pauses')).rows[0].n,
    leaves:(await q('SELECT count(*)::int AS n FROM msg_conversation_leaves')).rows[0].n});
  const trustBroadcast=()=>socket.broadcastToConversation.mock.calls.length;
  let trustEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
    expect(spec).toBe('systemNoReturn');expect(t).toBe(true);
    return actualInsert(client,spec,t,values,{stage:true,env:trustEnv});
  });
  const verifyTrust=async(action,user,conv,marker,status,bump)=>{
   const before=await trustCounts(),at=writes.length,signals=trustBroadcast(),committed=commits.length;
   let observedAfterCommit=false;
   socket.broadcastToConversation.mockImplementationOnce(()=>{
    observedAfterCommit=commits.length===committed+1;
   });
   expect((await trustCall(action,user,conv)).statusCode).toBe(status);
   expect(observedAfterCommit).toBe(true);
   expect(await trustCounts()).toEqual({...before,messages:before.messages+1,envelopes:before.envelopes+1,...bump(before)});
   const observed=writes.slice(at);
   expect(observed).toHaveLength(3);
   expect(new Set(observed.map(x=>x.role+':'+x.pid+':'+x.xid)).size).toBe(1);
   expect(observed[0].sql).toMatch(/msg_conversation_(pauses|leaves)/);
   expect(commits.length).toBe(committed+1);
   expect(trustBroadcast()).toBe(signals+1);
   const {rows:[row]}=await q(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id
      WHERE m.conversation_id=$1 AND m.sender_id=$2 AND m.content LIKE $3`,[conv,user,marker+'%']);
   expect(row).toMatchObject({conversation_id:conv,sender_id:user,message_type:'system',client_message_id:null,encryption_version:2});
   expect(primary.decrypt(row,env)).toBe(row.content);
   expect(()=>primary.decrypt({...row,conversation_id:trustForeign},env)).toThrow();
  };
  await verifyTrust('pauseConversation',customer,trustDirect,'This conversation was paused',201,b=>({pauses:b.pauses+1}));
  const alreadyPaused=await trustCounts(),pastSignals=trustBroadcast();
  expect((await trustCall('pauseConversation',helper,trustDirect)).statusCode).toBe(409);
  expect((await trustCall('resumeConversation',stranger,trustDirect)).statusCode).toBe(403);
  expect((await trustCall('pauseConversation',customer,trustForeign)).statusCode).toBe(403);
  expect((await trustCall('pauseConversation',customer,trustArchived)).statusCode).toBe(403);
  expect((await trustCall('leaveConversation',customer,trustDirect)).statusCode).toBe(400);
  expect((await trustCall('resumeConversation',customer,trustDirect,{impersonatedBy:owner})).statusCode).toBe(403);
  expect(await trustCounts()).toEqual(alreadyPaused);expect(trustBroadcast()).toBe(pastSignals);
  await verifyTrust('resumeConversation',helper,trustDirect,'This conversation was resumed',200,()=>({}));
  expect((await trustCall('resumeConversation',customer,trustDirect)).statusCode).toBe(409);
  // View-only assigned operator retains the existing safety leave policy,
  // unlike an unassigned membership or denied/expired grant.
  expect((await trustCall('leaveConversation',stranger,trustTeam)).statusCode).toBe(403);
  await q("UPDATE business_members SET expires_at=clock_timestamp()-interval '1 minute' WHERE member_id=$1",[agent]);
  expect((await trustCall('leaveConversation',agent,trustTeam)).statusCode).toBe(403);
  await q('UPDATE business_members SET expires_at=NULL WHERE member_id=$1',[agent]);
  await q("INSERT INTO membership_permission_overrides VALUES(1,1,'deny',null)");
  expect((await trustCall('leaveConversation',agent,trustTeam)).statusCode).toBe(403);
  await q('DELETE FROM membership_permission_overrides WHERE membership_id=1 AND permission_id=1');
  await q('UPDATE team_role_permissions SET allow=false WHERE permission_id=3');
  await verifyTrust('leaveConversation',agent,trustTeam,'A team member left',200,b=>({leaves:b.leaves+1}));
  await q('UPDATE team_role_permissions SET allow=true WHERE permission_id=3');
  const leftOnce=await trustCounts(),leftSignals=trustBroadcast();
  expect((await trustCall('leaveConversation',agent,trustTeam)).body.already).toBe(true);
  expect((await trustCall('pauseConversation',agent,trustTeam)).statusCode).toBe(403);
  expect(await trustCounts()).toEqual(leftOnce);expect(trustBroadcast()).toBe(leftSignals);
  const concurrentTrust=await Promise.all([trustCall('pauseConversation',customer,trustDirect),trustCall('pauseConversation',helper,trustDirect)]);
  expect(concurrentTrust.map(r=>r.statusCode).sort()).toEqual([201,409]);
  expect((await q('SELECT count(*)::int AS n FROM msg_conversation_pauses WHERE conversation_id=$1 AND resumed_at IS NULL',[trustDirect])).rows[0].n).toBe(1);
  expect((await trustCall('resumeConversation',helper,trustDirect)).statusCode).toBe(200);
  // Domain action stays durable even if optional system insert or its AEAD
  // fails; no plaintext-only message and no fanout/recovery duplicate.
  const failedBefore=await trustCounts(),failedSignals=trustBroadcast();
  trustEnv={};expect((await trustCall('pauseConversation',customer,trustFail)).statusCode).toBe(201);trustEnv=env;
  expect(await trustCounts()).toEqual({...failedBefore,pauses:failedBefore.pauses+1});
  expect((await trustCall('pauseConversation',customer,trustFail)).statusCode).toBe(409);
  await q('ALTER TABLE message_content_envelopes ADD CONSTRAINT fixture_trust_shadow_fail CHECK(false) NOT VALID');
  expect((await trustCall('resumeConversation',helper,trustFail)).statusCode).toBe(200);
  await q('ALTER TABLE message_content_envelopes DROP CONSTRAINT fixture_trust_shadow_fail');
  expect(await trustCounts()).toEqual({...failedBefore,pauses:failedBefore.pauses+1});
  expect(trustBroadcast()).toBe(failedSignals);
  expect((await trustCall('resumeConversation',helper,trustFail)).statusCode).toBe(409);
  await q('ALTER TABLE messages ADD CONSTRAINT fixture_trust_original_fail CHECK(false) NOT VALID');
  expect((await trustCall('pauseConversation',customer,trustFail)).statusCode).toBe(201);
  await q('ALTER TABLE messages DROP CONSTRAINT fixture_trust_original_fail');
  expect(trustBroadcast()).toBe(failedSignals);
  expect((await trustCounts()).messages).toBe(failedBefore.messages);
  expect((await trustCall('resumeConversation',helper,trustFail)).statusCode).toBe(200);
  // Exact trigger-row identity is checked before any optional message.
  const triggerBefore=await trustCounts(),triggerSignals=trustBroadcast();
  await q(`CREATE FUNCTION fixture_wrong_trust_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN NEW.conversation_id := '${trustForeign}'::uuid; RETURN NEW; END;$$;
   CREATE TRIGGER fixture_wrong_trust_trigger BEFORE INSERT ON msg_conversation_pauses
   FOR EACH ROW EXECUTE FUNCTION fixture_wrong_trust_trigger()`);
  expect((await trustCall('pauseConversation',customer,trustFail)).statusCode).toBe(500);
  await q('DROP TRIGGER fixture_wrong_trust_trigger ON msg_conversation_pauses; DROP FUNCTION fixture_wrong_trust_trigger()');
  expect(await trustCounts()).toEqual(triggerBefore);expect(trustBroadcast()).toBe(triggerSignals);
  // Contention/erasure and ambiguous preexisting old rows never emit events.
  await q('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[helper]);
  expect((await trustCall('pauseConversation',customer,trustFail)).statusCode).toBe(403);
  await q('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[helper]);
  await q(`INSERT INTO msg_conversation_pauses(conversation_id,paused_by,expires_at)
   VALUES($1,$2,NOW()+interval '1 hour'),($1,$2,NOW()+interval '2 hours')`,[trustFail,customer]);
  const ambiguous=await trustCounts();
  expect((await trustCall('resumeConversation',customer,trustFail)).statusCode).toBe(409);
  expect(await trustCounts()).toEqual(ambiguous);
  primarySpy.mockRestore();primarySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;
  // OFF keeps existing permissive archive trust and body-only optional
  // message behavior. No fixture flag becomes a production gate.
  const legacyTrust=await trustCounts();
  expect((await trustCall('pauseConversation',customer,trustArchived)).statusCode).toBe(201);
  expect(await trustCounts()).toEqual({...legacyTrust,pauses:legacyTrust.pauses+1,messages:legacyTrust.messages+1});

  checkpoint('admin inbox');
  const adminSend=require('../controllers/adminMessageController');
  const [inboxTarget,inboxSecond,inboxThird,inboxFourth,inboxInternal]=[401,402,403,404,405].map(id);
  await q(`INSERT INTO users(id,first_name,last_name,role,email,is_internal_contact_domain)
   SELECT x,'Synthetic','Target','customer','fixture@example.invalid',x=$2 FROM unnest($1::uuid[]) x`,
   [[inboxTarget,inboxSecond,inboxThird,inboxFourth,inboxInternal],inboxInternal]);
  await q('UPDATE users SET totp_enabled=true WHERE id=ANY($1::uuid[])',[[supportAdmin,adminGrantor,superGrantor]]);
  const {rows:[inboxGrant]}=await q(`INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at)
   VALUES($1,$2,'["message_users"]',NOW()+interval '1 hour') RETURNING id`,[superGrantor,supportAdmin]);
  const {rows:[inboxParent]}=await q(`INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at)
   VALUES($1,$2,'["message_users"]',NOW()+interval '1 hour') RETURNING id`,[superGrantor,adminGrantor]);
  // Earlier unrelated fixture routes intentionally use duplicate seeded
  // pairs. Enforce the real 064 personal/business uniqueness conditions on
  // the exact fresh admin pair subset without modifying those old fixtures.
  await q(`CREATE UNIQUE INDEX fixture_admin_personal ON conversations(customer_id,helper_id)
    WHERE job_id IS NULL AND business_id IS NULL AND customer_id IN ('${supportAdmin}','${adminGrantor}','${superGrantor}');
   CREATE UNIQUE INDEX fixture_admin_business ON conversations(customer_id,helper_id,business_id)
    WHERE job_id IS NULL AND business_id IS NOT NULL AND customer_id IN ('${supportAdmin}','${adminGrantor}','${superGrantor}')`);
  const inboxBusiness=id(410);
  await q("INSERT INTO conversations(id,customer_id,helper_id,business_id,status) VALUES($1,$2,$3,4,'active')",[inboxBusiness,supportAdmin,inboxTarget]);
  const adminCall=async(actor,target,key,content='Synthetic admin notice',extra={})=>{
   const res=response();await adminSend.send({user:{id:actor,role:actor===superGrantor?'super_admin':'admin',first_name:'Stale',last_name:'Name'},
     params:{userId:target},body:{clientMessageId:key==null?null:id(key),content},headers:{},get:()=>undefined,...extra},res);return res;
  };
  const inboxCounts=async()=>({...await count(),audit:(await q('SELECT count(*)::int AS n FROM admin_audit_log')).rows[0].n});
  const inboxFanout=()=>socket.broadcastToUser.mock.calls.length;
  let inboxEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('systemKeyedIdTime');expect(t).toBe(true);return actualInsert(client,spec,t,values,{stage:true,env:inboxEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  const inboxBase=await inboxCounts(),inboxAt=writes.length,fanoutAt=inboxFanout();
  const firstInbox=await adminCall(supportAdmin,inboxTarget,411);
  expect(firstInbox.statusCode).toBe(201);
  expect(firstInbox.body.conversation_id).not.toBe(inboxBusiness);
  const [inboxMessage]=await scheduledBody(411);
  expect(inboxMessage).toMatchObject({id:firstInbox.body.message_id,conversation_id:firstInbox.body.conversation_id,sender_id:supportAdmin,message_type:'system',encryption_version:2});
  expect(primary.decrypt(inboxMessage,env)).toBe('Synthetic admin notice');
  expect((await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[inboxMessage.id])).rows).toEqual([{recipient_id:inboxTarget,payload:expect.objectContaining({senderName:'OxSteed Admin',body:'Synthetic admin notice',actionUrl:'/messages/'+inboxMessage.conversation_id})}]);
  const {rows:[sealedAudit]}=await q("SELECT admin_id,target_id,description,after_state,entry_hash FROM admin_audit_log WHERE after_state->>'message_id'=$1",[inboxMessage.id]);
  expect(sealedAudit).toEqual({admin_id:supportAdmin,target_id:inboxTarget,description:'Admin message sent',
   after_state:{conversation_id:inboxMessage.conversation_id,message_id:inboxMessage.id,writer:'admin_inbox'},entry_hash:expect.stringMatching(/^[0-9a-f]{64}$/)});
  expect(JSON.stringify(sealedAudit)).not.toContain('Synthetic admin notice');expect(JSON.stringify(sealedAudit)).not.toContain('fixture@example.invalid');
  expect(await inboxCounts()).toEqual({...inboxBase,messages:inboxBase.messages+1,envelopes:inboxBase.envelopes+1,intents:inboxBase.intents+1,audit:inboxBase.audit+1});
  expect(inboxFanout()).toBe(fanoutAt+2);
  const inboxWrites=writes.slice(inboxAt);
  expect(inboxWrites.filter(r=>/INSERT INTO (messages|message_content_envelopes|message_notification_outbox|admin_audit_log)/i.test(r.sql))).toHaveLength(4);
  expect(new Set(inboxWrites.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  const inboxStable=await inboxCounts(),inboxStableSignals=inboxFanout();
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(200);
  await q('UPDATE users SET totp_enabled=false WHERE id=$1',[supportAdmin]);
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(403);
  await q('UPDATE users SET totp_enabled=true WHERE id=$1',[supportAdmin]);

  expect((await adminCall(supportAdmin,inboxTarget,411,'Changed notice')).statusCode).toBe(409);
  expect((await adminCall(supportAdmin,inboxTarget,null)).statusCode).toBe(400);
  expect((await adminCall(supportAdmin,inboxTarget,412,'Synthetic',{isImpersonated:true})).statusCode).toBe(403);
  expect((await adminCall(customer,inboxTarget,412)).statusCode).toBe(403);
  expect((await adminCall(supportAdmin,inboxInternal,412)).statusCode).toBe(404);
  await q("UPDATE users SET is_active=false WHERE id=$1",[inboxTarget]);
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(404);
  await q("UPDATE users SET is_active=true WHERE id=$1",[inboxTarget]);
  await q("UPDATE users SET pseudonymized_at=NOW() WHERE id=$1",[inboxTarget]);
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(404);
  await q("UPDATE users SET pseudonymized_at=NULL WHERE id=$1",[inboxTarget]);
  await q("UPDATE conversations SET status='archived' WHERE id=$1",[inboxMessage.conversation_id]);
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(409);
  await q("UPDATE conversations SET status='active' WHERE id=$1",[inboxMessage.conversation_id]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',inboxMessage.id]);
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[inboxMessage.content_encrypted,inboxMessage.id]);
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[inboxGrant.id]);
  expect((await adminCall(supportAdmin,inboxTarget,411)).statusCode).toBe(403);
  await q('UPDATE admin_permission_grants SET revoked_at=NULL,region_id=$2 WHERE id=$1',[inboxGrant.id,region.id]);
  expect((await adminCall(supportAdmin,inboxTarget,412)).statusCode).toBe(403);
  await q("UPDATE admin_permission_grants SET region_id=NULL,expires_at=NOW()-interval '1 minute' WHERE id=$1",[inboxGrant.id]);
  expect((await adminCall(supportAdmin,inboxTarget,412)).statusCode).toBe(403);
  await q("UPDATE admin_permission_grants SET expires_at=NOW()+interval '1 hour' WHERE id=$1",[inboxGrant.id]);
  const adminGrantLock=await ownerPool.connect();
  try {
   await adminGrantLock.query('BEGIN');
   await adminGrantLock.query('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[inboxGrant.id]);
   expect((await adminCall(supportAdmin,inboxTarget,412)).statusCode).toBe(503);
  }finally{await adminGrantLock.query('ROLLBACK');adminGrantLock.release();}
  expect(await inboxCounts()).toEqual(inboxStable);expect(inboxFanout()).toBe(inboxStableSignals);
  const chainLock=await ownerPool.connect();
  try {
   await chainLock.query('BEGIN');
   await chainLock.query('SELECT pg_advisory_xact_lock(406,1)');
   expect((await adminCall(supportAdmin,inboxSecond,413)).statusCode).toBe(503);
  }finally{await chainLock.query('ROLLBACK');chainLock.release();}
  expect(await inboxCounts()).toEqual(inboxStable);expect(inboxFanout()).toBe(inboxStableSignals);
  inboxEnv={};expect((await adminCall(supportAdmin,inboxSecond,413)).statusCode).toBe(503);inboxEnv=env;
  for(const [table,constraint] of [['message_content_envelopes','fixture_admin_shadow_deny'],['message_notification_outbox','fixture_admin_intent_deny'],['admin_audit_log','fixture_admin_audit_deny']]){
   await q(`ALTER TABLE ${table} ADD CONSTRAINT ${constraint} CHECK(false) NOT VALID`);
   expect((await adminCall(supportAdmin,inboxSecond,413)).statusCode).toBe(500);
   await q(`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
  }
  await q(`CREATE FUNCTION fixture_admin_audit_suppress() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END;$$;
    CREATE TRIGGER zz_fixture_admin_audit_suppress BEFORE INSERT ON admin_audit_log FOR EACH ROW EXECUTE FUNCTION fixture_admin_audit_suppress()`);
  expect((await adminCall(supportAdmin,inboxSecond,413)).statusCode).toBe(500);
  await q('DROP TRIGGER zz_fixture_admin_audit_suppress ON admin_audit_log; DROP FUNCTION fixture_admin_audit_suppress()');
  expect((await q('SELECT count(*)::int n FROM conversations WHERE customer_id=$1 AND helper_id=$2',[supportAdmin,inboxSecond])).rows[0].n).toBe(0);
  expect(await inboxCounts()).toEqual(inboxStable);expect(inboxFanout()).toBe(inboxStableSignals);
  // Admin-to-admin target must have current inbox grant; canonical reverse
  // direction uses one parent and same key with a different author conflicts.
  const reverse=await adminCall(supportAdmin,adminGrantor,414);
  expect(reverse.statusCode).toBe(201);
  await q('UPDATE users SET totp_enabled=false WHERE id=$1',[adminGrantor]);
  expect((await adminCall(supportAdmin,adminGrantor,414)).statusCode).toBe(403);
  await q('UPDATE users SET totp_enabled=true WHERE id=$1',[adminGrantor]);

  expect((await adminCall(adminGrantor,supportAdmin,414)).statusCode).toBe(409);
  const reverseLeg=await adminCall(adminGrantor,supportAdmin,415);
  expect(reverseLeg.statusCode).toBe(201);expect(reverseLeg.body.conversation_id).toBe(reverse.body.conversation_id);
  expect((await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[reverseLeg.body.message_id])).rows).toEqual([{recipient_id:supportAdmin,payload:expect.objectContaining({senderName:'Synthetic Grantor',actionUrl:'/admin/messages?conversation='+reverse.body.conversation_id})}]);
  // Delegation from an admin with the current direct global authority.
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[inboxGrant.id]);
  const {rows:[adminDelegation]}=await q(`INSERT INTO delegation_grants(grantor_admin_id,grantee_admin_id,scopes,expires_at)
    VALUES($1,$2,ARRAY['message_users'],NOW()+interval '1 hour') RETURNING id`,[adminGrantor,supportAdmin]);
  const delegatedInbox=await Promise.all([adminCall(supportAdmin,inboxThird,416),adminCall(supportAdmin,inboxThird,416)]);
  expect(delegatedInbox.map(r=>r.statusCode).sort()).toEqual([200,201]);
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[inboxParent.id]);
  expect((await adminCall(supportAdmin,inboxThird,416)).statusCode).toBe(403);
  expect((await adminCall(superGrantor,supportAdmin,417)).statusCode).toBe(403);
  await q('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[inboxParent.id]);
  await q("UPDATE delegation_grants SET status='revoked',revoked_at=NOW() WHERE id=$1",[adminDelegation.id]);
  expect((await adminCall(supportAdmin,inboxThird,416)).statusCode).toBe(403);
  await q("UPDATE delegation_grants SET status='active',revoked_at=NULL WHERE id=$1",[adminDelegation.id]);
  // The deployed audit chain orders by time, not sequence alone. Rehearse
  // older open TX appending after another newer audit committed first.
  const orderedClient=await writerPool.connect();
  try {
   await orderedClient.query('BEGIN');
   await orderedClient.query('SELECT pg_sleep(0.003)');
   await require('../services/auditService').logAdminAction({adminId:superGrantor,action:'fixture_interleaved',targetType:'user',targetId:inboxFourth});
   await require('../services/auditService').logAdminAction({client:orderedClient,orderedClock:true,adminId:superGrantor,action:'fixture_ordered',targetType:'user',targetId:inboxFourth});
   await orderedClient.query('COMMIT');
  }finally{orderedClient.release();}
  expect((await q('SELECT valid,broken_count::int AS broken FROM verify_admin_audit_hash_chain()')).rows[0]).toEqual({valid:true,broken:0});
  // A preexisting support-origin thread in the exact pair is not an admin
  // inbox thread; ordinary user→admin support direction is not searched.
  await q("INSERT INTO conversations(customer_id,helper_id,status,support_client_request_id) VALUES($1,$2,'active',$3)",[supportAdmin,inboxFourth,id(418)]);
  expect((await adminCall(supportAdmin,inboxFourth,419)).statusCode).toBe(409);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;
  await q('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[inboxGrant.id]);
  // Legacy replay acknowledges changed content and first unrelated scope;
  // source OFF remains unchanged.
  const oldAdmin=await adminCall(supportAdmin,inboxSecond,420);
  expect(oldAdmin.statusCode).toBe(201);
  const [oldAdminBody]=await scheduledBody(420);
  expect(oldAdminBody.content_encrypted).toBeNull();
  expect((await adminCall(supportAdmin,inboxSecond,420,'Changed old request')).statusCode).toBe(200);
  // Newly staged retries cannot adopt historical plaintext-only originals.
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>actualInsert(client,spec,t,values,{stage:true,env}));
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  expect((await adminCall(supportAdmin,inboxSecond,420)).statusCode).toBe(409);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;

  checkpoint('super user message');
  // Actual /super/users/:userId/message writer accepts current global
  // regular-admin grants as well as true super-admins; non-admin target only.
  const superMessage=require('../controllers/superAdminController');
  const [superTarget,superTargetFail,superTargetOld]=[451,452,453].map(id);
  await q(`INSERT INTO users(id,first_name,last_name,role,email,is_internal_contact_domain)
   SELECT x,'Synthetic','Target','customer','fixture@example.invalid',false FROM unnest($1::uuid[]) x`,
   [[superTarget,superTargetFail,superTargetOld]]);
  const superBusiness=id(454);
  await q("INSERT INTO conversations(id,customer_id,helper_id,business_id,status) VALUES($1,$2,$3,4,'active')",[superBusiness,superGrantor,superTarget]);
  const superCall=async(actor,target,key,content='Synthetic user system notice',extra={})=>{
   const res=response();await superMessage.sendAdminMessage({user:{id:actor,role:actor===superGrantor?'super_admin':'admin',first_name:'Stale',last_name:'Name'},
     params:{userId:target},body:{clientMessageId:key==null?null:id(key),content},headers:{},get:()=>undefined,...extra},res);return res;
  };
  let superEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('systemKeyedIdTime');expect(t).toBe(true);return actualInsert(client,spec,t,values,{stage:true,env:superEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  const superAt=writes.length,superBase=await inboxCounts(),superSignals=inboxFanout(),superCommit=commits.length;
  let superAfterCommit=false;
  socket.broadcastToUser.mockImplementationOnce(()=>{superAfterCommit=commits.length===superCommit+1});
  const firstSuper=await superCall(superGrantor,superTarget,455,'  Synthetic user system notice  ');
  expect(firstSuper.statusCode).toBe(201);expect(superAfterCommit).toBe(true);
  expect(firstSuper.body.conversation_id).not.toBe(superBusiness);
  const [superPrimary]=await scheduledBody(455);
  expect(superPrimary).toMatchObject({id:firstSuper.body.message_id,conversation_id:firstSuper.body.conversation_id,sender_id:superGrantor,message_type:'system',encryption_version:2});
  expect(primary.decrypt(superPrimary,env)).toBe('Synthetic user system notice');
  expect((await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[superPrimary.id])).rows).toEqual([{recipient_id:superTarget,payload:expect.objectContaining({senderName:'OxSteed Admin',body:'Synthetic user system notice',actionUrl:'/messages/'+superPrimary.conversation_id})}]);
  const {rows:[superAudit]}=await q("SELECT admin_id,target_id,description,after_state,entry_hash FROM admin_audit_log WHERE after_state->>'message_id'=$1",[superPrimary.id]);
  expect(superAudit).toEqual({admin_id:superGrantor,target_id:superTarget,description:'Admin message sent',
   after_state:{conversation_id:superPrimary.conversation_id,message_id:superPrimary.id,writer:'super_user_message'},entry_hash:expect.stringMatching(/^[0-9a-f]{64}$/)});
  expect(JSON.stringify(superAudit)).not.toContain('Synthetic user system notice');expect(JSON.stringify(superAudit)).not.toContain('fixture@example.invalid');
  expect(await inboxCounts()).toEqual({...superBase,messages:superBase.messages+1,envelopes:superBase.envelopes+1,intents:superBase.intents+1,audit:superBase.audit+1});
  expect(inboxFanout()).toBe(superSignals+1);
  expect(socket.broadcastToUser.mock.calls.at(-1)).toEqual([superTarget,'new_message',expect.objectContaining({sender:expect.objectContaining({first_name:'Synthetic',last_name:'Super',role:'super_admin'})})]);
  const superWrites=writes.slice(superAt);
  expect(superWrites.filter(r=>/INSERT INTO (messages|message_content_envelopes|message_notification_outbox|admin_audit_log)/i.test(r.sql))).toHaveLength(4);
  expect(new Set(superWrites.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  const superStable=await inboxCounts(),superStableSignals=inboxFanout();
  expect((await superCall(superGrantor,superTarget,455)).statusCode).toBe(200);
  expect((await superCall(superGrantor,superTarget,455,'Different notice')).statusCode).toBe(409);
  expect((await adminCall(superGrantor,superTarget,455,'Synthetic user system notice')).statusCode).toBe(409);
  expect((await superCall(supportAdmin,inboxTarget,411,'Synthetic admin notice')).statusCode).toBe(409);
  expect((await superCall(superGrantor,superTarget,null)).statusCode).toBe(400);
  expect((await superCall(superGrantor,adminGrantor,456)).statusCode).toBe(404);
  expect((await superCall(superGrantor,superGrantor,456)).statusCode).toBe(404);
  expect((await superCall(superGrantor,inboxInternal,456)).statusCode).toBe(404);
  expect((await superCall(superGrantor,superTarget,456,'Synthetic',{isImpersonated:true})).statusCode).toBe(403);
  expect((await superCall(customer,superTarget,456)).statusCode).toBe(403);
  await q('UPDATE users SET totp_enabled=false WHERE id=$1',[superGrantor]);
  expect((await superCall(superGrantor,superTarget,455)).statusCode).toBe(403);
  await q('UPDATE users SET totp_enabled=true WHERE id=$1',[superGrantor]);
  const totpLock=await ownerPool.connect();
  try{
   await totpLock.query('BEGIN');await totpLock.query('UPDATE users SET totp_enabled=false WHERE id=$1',[superGrantor]);
   expect((await superCall(superGrantor,superTarget,456)).statusCode).toBe(503);
  }finally{await totpLock.query('ROLLBACK');totpLock.release();}
  await q("UPDATE users SET role='admin' WHERE id=$1",[superGrantor]);
  expect((await superCall(superGrantor,superTarget,455)).statusCode).toBe(403);
  await q("UPDATE users SET role='super_admin' WHERE id=$1",[superGrantor]);
  await q("UPDATE users SET pseudonymized_at=NOW() WHERE id=$1",[superTarget]);
  expect((await superCall(superGrantor,superTarget,455)).statusCode).toBe(404);
  await q("UPDATE users SET pseudonymized_at=NULL WHERE id=$1",[superTarget]);
  await q("UPDATE conversations SET status='archived' WHERE id=$1",[superPrimary.conversation_id]);
  expect((await superCall(superGrantor,superTarget,455)).statusCode).toBe(409);
  await q("UPDATE conversations SET status='active' WHERE id=$1",[superPrimary.conversation_id]);
  expect((await superCall(supportAdmin,inboxFourth,456)).statusCode).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',superPrimary.id]);
  expect((await superCall(superGrantor,superTarget,455)).statusCode).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[superPrimary.content_encrypted,superPrimary.id]);
  superEnv={};expect((await superCall(superGrantor,superTargetFail,457)).statusCode).toBe(503);superEnv=env;
  for(const [table,constraint] of [['messages','fixture_super_original_deny'],['message_content_envelopes','fixture_super_shadow_deny'],['message_notification_outbox','fixture_super_intent_deny'],['admin_audit_log','fixture_super_audit_deny']]){
   await q(`ALTER TABLE ${table} ADD CONSTRAINT ${constraint} CHECK(false) NOT VALID`);
   expect((await superCall(superGrantor,superTargetFail,457)).statusCode).toBe(500);
   await q(`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
  }
  expect((await q('SELECT count(*)::int n FROM conversations WHERE customer_id=$1 AND helper_id=$2',[superGrantor,superTargetFail])).rows[0].n).toBe(0);
  expect(await inboxCounts()).toEqual(superStable);expect(inboxFanout()).toBe(superStableSignals);
  // Same exact real grant and delegated parent controls this named route.
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[inboxGrant.id]);
  const delegatedSuper=await Promise.all([superCall(supportAdmin,superTarget,458),superCall(supportAdmin,superTarget,458)]);
  expect(delegatedSuper.map(r=>r.statusCode).sort()).toEqual([200,201]);
  await q('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[inboxParent.id]);
  expect((await superCall(supportAdmin,superTarget,458)).statusCode).toBe(403);
  await q('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[inboxParent.id]);
  await q("UPDATE delegation_grants SET status='revoked',revoked_at=NOW() WHERE id=$1",[adminDelegation.id]);
  expect((await superCall(supportAdmin,superTarget,458)).statusCode).toBe(403);
  await q("UPDATE delegation_grants SET status='active',revoked_at=NULL WHERE id=$1",[adminDelegation.id]);
  // Existing direct admin caller also accepted by this route.
  await q('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[inboxGrant.id]);
  expect((await superCall(supportAdmin,superTargetFail,459)).statusCode).toBe(201);
  expect((await q('SELECT valid,broken_count::int AS broken FROM verify_admin_audit_hash_chain()')).rows[0]).toEqual({valid:true,broken:0});
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;
  const oldSuper=await superCall(superGrantor,superTargetOld,460);
  expect(oldSuper.statusCode).toBe(201);
  expect((await scheduledBody(460))[0].content_encrypted).toBeNull();
  expect((await superCall(superGrantor,superTargetOld,460,'Changed legacy notice')).statusCode).toBe(200);
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>actualInsert(client,spec,t,values,{stage:true,env}));
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  expect((await superCall(superGrantor,superTargetOld,460)).statusCode).toBe(409);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;

  checkpoint('non-spending payment request');
  const requestController=require('../controllers/chatOxsteedCreditPaymentController');
  const requestTools=require('../services/chatOxsteedCreditPayment');
  let requestEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);return actualInsert(client,spec,t,values,{stage:true,env:requestEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  const paymentCall=async(key,conv=personal,actor=helper,extra={},requestExtra={})=>{
   const res=response();let err;
   await requestController.requestPayment({user:{id:actor,first_name:'Synthetic',last_name:'Provider'},
    body:{conversationId:conv,amount_cents:2650,currency:conv===linked?'HTG':'USD',memo:'Fixture payment memo',
      preface:'Fixture request only',idempotencyKey:key==null?null:'fixture-pay-request-'+key,...extra},
    headers:{},get:()=>undefined,...requestExtra},res,e=>err=e);
   return {status:err?.status||err?.statusCode||(err?500:res.statusCode),code:err?.code||res.body?.code,body:res.body};
  };
  const paymentCounts=async()=>({...await count(),
   requests:(await q('SELECT count(*)::int n FROM chat_payment_requests')).rows[0].n,
   proofs:(await q('SELECT count(*)::int n FROM chat_proof_of_payments')).rows[0].n,
   refunds:(await q('SELECT count(*)::int n FROM chat_credit_refunds')).rows[0].n});
  const quoteSettlements=async()=> (await q(`SELECT 'helper' AS kind,id::text,amount_paid_cents,payment_status,last_credit_txn_id FROM helper_quotes
    UNION ALL SELECT 'business',id::text,amount_paid_cents,payment_status,last_credit_txn_id FROM business_quotes ORDER BY kind,id`)).rows;
  const moneyBefore=await quoteSettlements();
  const requestBase=await paymentCounts(),requestAt=writes.length,requestSignal=socket.broadcastToConversation.mock.calls.length,requestCommit=commits.length;
  let requestAfterCommit=false;
  socket.broadcastToConversation.mockImplementationOnce(()=>{requestAfterCommit=commits.length===requestCommit+1});
  const helperRequest=await paymentCall(501,personal,helper,{quoteKind:'helper',quoteId:helperQuote.body.quote.id});
  expect(helperRequest.status).toBe(201);expect(requestAfterCommit).toBe(true);
  expect(helperRequest.body.paymentRequest).toMatchObject({status:'open',amount_cents:2650,currency:'USD',helper_id:helper,business_id:null,quote_kind:'helper',quote_id:helperQuote.body.quote.id,paid_pop_id:null,credit_txn_id:null});
  const {rows:[requestRow]}=await q('SELECT * FROM chat_payment_requests WHERE id=$1',[helperRequest.body.paymentRequest.id]);
  const expectedRequestKey=requestTools.chatRequestStoredKey('payment',helper,personal,'fixture-pay-request-501');
  const expectedMessageKey=requestTools.chatRequestMessageClientId('payment',helper,personal,'fixture-pay-request-501');
  expect(requestRow).toMatchObject({idempotency_key:expectedRequestKey,requested_by:helper,request_type:'payment',message_id:helperRequest.body.message.id,refunded_amount_cents:0});
  const {rows:[requestPrimary]}=await q('SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.id=$1',[requestRow.message_id]);
  expect(requestPrimary).toMatchObject({sender_id:helper,conversation_id:personal,client_message_id:expectedMessageKey,message_type:'text',encryption_version:2,content:'Fixture request only\n'+helperRequest.body.marker});
  expect(primary.decrypt(requestPrimary,env)).toBe(requestPrimary.content);
  expect((await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[requestPrimary.id])).rows).toEqual([{recipient_id:customer,payload:expect.objectContaining({body:requestPrimary.content,messageId:requestPrimary.id})}]);
  const requestWrites=writes.slice(requestAt);
  expect(requestWrites.filter(r=>/INSERT INTO (messages|message_content_envelopes|message_notification_outbox|chat_payment_requests)|UPDATE chat_payment_requests/i.test(r.sql))).toHaveLength(5);
  expect(new Set(requestWrites.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  expect(await paymentCounts()).toEqual({...requestBase,requests:requestBase.requests+1,messages:requestBase.messages+1,envelopes:requestBase.envelopes+1,intents:requestBase.intents+1});
  expect(socket.broadcastToConversation.mock.calls.length).toBe(requestSignal+2);
  const stablePayment=await paymentCounts(),stablePaymentSignals=socket.broadcastToConversation.mock.calls.length;
  const helperFields={quoteKind:'helper',quoteId:helperQuote.body.quote.id};
  expect((await paymentCall(501,personal,helper,helperFields)).status).toBe(200);
  expect((await paymentCall(501,personal,helper,{...helperFields,amount_cents:1000})).status).toBe(409);
  expect((await paymentCall(501,personal,helper,{...helperFields,memo:'Changed memo'})).status).toBe(409);
  expect((await paymentCall(501,personal,helper,{...helperFields,preface:'Changed preface'})).status).toBe(409);
  expect((await paymentCall(502,personal,customer)).status).toBe(403);
  expect((await paymentCall(502,personal,stranger)).status).toBe(403);
  expect((await paymentCall(502,personal,helper,{}, {isImpersonated:true})).status).toBe(403);
  expect((await paymentCall(null)).status).toBe(400);
  expect((await paymentCall(502,personal,helper,{currency:'USDX'})).status).toBe(400);
  expect((await paymentCall(502,personal,helper,{currency:'JPY'})).status).toBe(400);
  expect((await paymentCall(502,personal,helper,{preface:'[payment_req:fake]'})).status).toBe(400);
  expect((await paymentCall(502,personal,helper,{memo:'[pop:fake]'})).status).toBe(400);
  expect((await paymentCall(502,foreign,helper,helperFields)).status).toBe(409);
  expect((await paymentCall(502,personal,helper,{quoteKind:'business',quoteId:businessQuote.body.quote.id})).status).toBe(409);
  expect((await paymentCall(502,personal,helper,{...helperFields,currency:'HTG'})).status).toBe(409);
  expect((await paymentCall(502,personal,helper,{...helperFields,amount_cents:2651})).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',requestPrimary.id]);
  expect((await paymentCall(501,personal,helper,helperFields)).status).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[requestPrimary.content_encrypted,requestPrimary.id]);
  await q('UPDATE chat_payment_requests SET message_id=$1 WHERE id=$2',[quotePrimary.id,requestRow.id]);
  expect((await paymentCall(501,personal,helper,helperFields)).status).toBe(409);
  await q('UPDATE chat_payment_requests SET message_id=NULL WHERE id=$1',[requestRow.id]);
  expect((await paymentCall(501,personal,helper,helperFields)).status).toBe(409);
  await q('UPDATE chat_payment_requests SET message_id=$1 WHERE id=$2',[requestPrimary.id,requestRow.id]);
  await q("UPDATE chat_payment_requests SET status='paid' WHERE id=$1",[requestRow.id]);
  expect((await paymentCall(501,personal,helper,helperFields)).status).toBe(409);
  await q("UPDATE chat_payment_requests SET status='open',expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[requestRow.id]);
  expect((await paymentCall(501,personal,helper,helperFields)).status).toBe(410);
  await q("UPDATE chat_payment_requests SET expires_at=$2 WHERE id=$1",[requestRow.id,requestRow.expires_at]);
  await q('UPDATE helper_quotes SET amount_paid_cents=1 WHERE id=$1',[helperQuote.body.quote.id]);
  expect((await paymentCall(502,personal,helper,helperFields)).status).toBe(409);
  await q("UPDATE helper_quotes SET amount_paid_cents=0,valid_until=NOW()-INTERVAL '1 minute' WHERE id=$1",[helperQuote.body.quote.id]);
  expect((await paymentCall(502,personal,helper,helperFields)).status).toBe(409);
  await q("UPDATE helper_quotes SET valid_until=NULL WHERE id=$1",[helperQuote.body.quote.id]);
  expect(await paymentCounts()).toEqual(stablePayment);expect(socket.broadcastToConversation.mock.calls.length).toBe(stablePaymentSignals);
  requestEnv={};expect((await paymentCall(503,personal,helper,helperFields)).status).toBe(503);requestEnv=env;
  for(const [table,constraint,expression] of [
    ['chat_payment_requests','fixture_request_domain_deny','false'],
    ['messages','fixture_request_original_deny','false'],
    ['message_content_envelopes','fixture_request_shadow_deny','false'],
    ['message_notification_outbox','fixture_request_intent_deny','false'],
    ['chat_payment_requests','fixture_request_link_deny','message_id IS NULL']
  ]){
   await q(`ALTER TABLE ${table} ADD CONSTRAINT ${constraint} CHECK(${expression}) NOT VALID`);
   expect((await paymentCall(503,personal,helper,helperFields)).status).toBe(500);
   await q(`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
  }
  await q(`CREATE FUNCTION fixture_wrong_request_link() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN IF NEW.message_id IS NOT NULL THEN NEW.message_id := '${quotePrimary.id}'; END IF; RETURN NEW; END;$$;
     CREATE TRIGGER fixture_wrong_request_link BEFORE UPDATE ON chat_payment_requests FOR EACH ROW EXECUTE FUNCTION fixture_wrong_request_link()`);
  expect((await paymentCall(503,personal,helper,helperFields)).status).toBe(409);
  await q('DROP TRIGGER fixture_wrong_request_link ON chat_payment_requests; DROP FUNCTION fixture_wrong_request_link()');
  expect(await paymentCounts()).toEqual(stablePayment);expect(socket.broadcastToConversation.mock.calls.length).toBe(stablePaymentSignals);
  const payLock=await ownerPool.connect();
  try{
   await payLock.query('BEGIN');await payLock.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[helper]);
   expect((await paymentCall(503,personal,helper,helperFields)).status).toBe(503);
  }finally{await payLock.query('ROLLBACK');payLock.release();}
  const paymentConcurrent=await Promise.all([paymentCall(504,personal,helper,helperFields),paymentCall(504,personal,helper,helperFields)]);
  expect(paymentConcurrent.map(r=>r.status).sort()).toEqual([200,201]);
  const businessFields={quoteKind:'business',quoteId:businessQuote.body.quote.id,businessId:999};
  const businessAt=writes.length;
  const businessRequest=await paymentCall(505,linked,owner,businessFields);
  expect(businessRequest.status).toBe(201);
  expect(businessRequest.body.paymentRequest).toMatchObject({amount_cents:2650,currency:'HTG',business_id:'4',helper_id:agent,status:'open',credit_txn_id:null});
  const businessWrites=writes.slice(businessAt).filter(r=>!/^(?:INSERT INTO business_messages|UPDATE business_conversations|UPDATE business_messages)\b/i.test(r.sql.trim()));
  expect(new Set(businessWrites.map(r=>r.pid+':'+r.xid)).size).toBe(1);
  expect((await q('SELECT recipient_id FROM message_notification_outbox WHERE message_id=$1 ORDER BY recipient_id',[businessRequest.body.message.id])).rows.map(r=>r.recipient_id)).toEqual([customer,agent].sort());
  expect((await paymentCall(506,linked,stranger,businessFields)).status).toBe(403);
  await q("UPDATE business_members SET status='inactive' WHERE business_id=4 AND member_id=$1",[agent]);
  expect((await paymentCall(506,linked,owner,businessFields)).status).toBe(403);
  await q("UPDATE business_members SET status='active' WHERE business_id=4 AND member_id=$1",[agent]);
  await q('UPDATE business_operating_policies SET version=8 WHERE business_id=4');
  expect((await paymentCall(506,linked,owner,businessFields)).code).toBe('quote_approval_required');
  await q('UPDATE business_operating_policies SET version=7 WHERE business_id=4');
  // Neither unreviewed financial handler reaches a ledger/provider in the
  // stage-on fixture; literal OFF product path is not changed or exercised.
  const financialBefore=await paymentCounts();
  for(const handler of [requestController.payWithOxsteedCredit,requestController.refundChatCreditPayment]){
   const res=response();await handler({user:{id:customer},body:{},params:{},headers:{}},res,e=>{throw e});
   expect(res.statusCode).toBe(503);expect(res.body.code).toBe('payment_message_stage_unavailable');
  }
  expect(await paymentCounts()).toEqual(financialBefore);
  expect(await quoteSettlements()).toEqual(moneyBefore);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;
  const legacyPayment=await paymentCall(507);
  expect(legacyPayment.status).toBe(201);
  expect((await q('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[legacyPayment.body.message.id])).rows[0].n).toBe(0);
  expect((await paymentCall(507,personal,helper,{preface:'Changed legacy preface'})).status).toBe(200);
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>actualInsert(client,spec,t,values,{stage:true,env}));
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  expect((await paymentCall(507)).status).toBe(409);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;

  checkpoint('non-spending tip request');
  const tipController=require('../controllers/msgMoneyController');
  // Status/catalog proof uses the actual later completed status constraint.
  // Earlier cases intentionally mutate synthetic booking status under owner;
  // do not imply full booking completion lifecycle or trigger verification.
  const completedMigration=migration('20261120020000_group3_booking_completed_status.sql');
  await q(completedMigration.slice(0,completedMigration.indexOf('CREATE OR REPLACE FUNCTION')));
  const tipBookingId=bookingCreated.body.booking.id,businessTipBookingId=businessCustomerBooking.body.booking.id;
  const alternativeTipBooking=concurrentBooking[0].body.booking.id;
  await q("UPDATE booking_requests SET status='completed' WHERE id=ANY($1::uuid[])",[[tipBookingId,businessTipBookingId,alternativeTipBooking]]);
  const [tipJobConv,tipJob,foreignTipJobConv,foreignTipJob,businessJobConv]=[551,552,553,554,555].map(id);
  await q("INSERT INTO jobs(id,client_id,assigned_helper_id,status) VALUES($1,$2,$3,'completed'),($4,$5,$3,'closed')",[tipJob,customer,helper,foreignTipJob,stranger]);
  await q(`INSERT INTO conversations(id,customer_id,helper_id,job_id,business_id,status)
    VALUES($1,$4,$5,$6,NULL,'active'),($2,$4,$5,$7,NULL,'active'),($3,$4,$8,$6,4,'active')`,
    [tipJobConv,foreignTipJobConv,businessJobConv,customer,helper,tipJob,foreignTipJob,agent]);
  const tipCall=async(key,conv=personal,actor=customer,extra={},requestExtra={})=>{
   const res=response();let err;
   await tipController.requestTip({user:{id:actor,first_name:'Synthetic',last_name:'Customer'},params:{conversationId:conv},
     body:{amount_cents:125,currency:conv===linked?'HTG':'USD',memo:'Fixture appreciation',
       idempotencyKey:key==null?null:'fixture-tip-'+key,...extra},headers:{},get:()=>undefined,...requestExtra},res,e=>err=e);
   return {status:err?.status||err?.statusCode||(err?500:res.statusCode),code:err?.code||res.body?.code,body:res.body};
  };
  let tipEnv=env;
  primary.STAGE_PRIMARY_MESSAGES=true;
  primarySpy=jest.spyOn(primary,'insertMessage').mockImplementation((client,spec,t,values)=>{
   expect(spec).toBe('artifact');expect(t).toBe(true);return actualInsert(client,spec,t,values,{stage:true,env:tipEnv});
  });
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  const tipBase=await paymentCounts(),tipAt=writes.length,tipSignals=socket.broadcastToConversation.mock.calls.length,tipUserSignals=socket.broadcastToUser.mock.calls.length;
  const tipMoneyBefore=await quoteSettlements();
  const firstTip=await tipCall(551,personal,customer,{bookingId:tipBookingId});
  expect(firstTip.status).toBe(201);
  expect(firstTip.body.paymentRequest).toMatchObject({requestType:'tip',status:'open',amount_cents:125,currency:'USD',helper_id:helper,business_id:null,quote_kind:null,quote_id:null,credit_txn_id:null,paid_pop_id:null});
  const {rows:[tipRow]}=await q('SELECT * FROM chat_payment_requests WHERE id=$1',[firstTip.body.paymentRequest.id]);
  expect(tipRow).toMatchObject({request_type:'tip',requested_by:customer,idempotency_key:requestTools.chatRequestStoredKey('tip',customer,personal,'fixture-tip-551'),message_id:firstTip.body.message.id,refunded_amount_cents:0});
  const {rows:[tipPrimary]}=await q('SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.id=$1',[tipRow.message_id]);
  expect(tipPrimary).toMatchObject({conversation_id:personal,sender_id:customer,message_type:'text',client_message_id:requestTools.chatRequestMessageClientId('tip',customer,personal,'fixture-tip-551'),encryption_version:2,content:'Tip added\n'+firstTip.body.marker});
  expect(primary.decrypt(tipPrimary,env)).toBe(tipPrimary.content);
  expect((await q('SELECT recipient_id,payload FROM message_notification_outbox WHERE message_id=$1',[tipPrimary.id])).rows).toEqual([{recipient_id:helper,payload:expect.objectContaining({body:tipPrimary.content,messageId:tipPrimary.id})}]);
  const tipWrites=writes.slice(tipAt);
  expect(tipWrites.filter(r=>/INSERT INTO (messages|message_content_envelopes|message_notification_outbox|chat_payment_requests)|UPDATE chat_payment_requests/i.test(r.sql))).toHaveLength(5);
  expect(new Set(tipWrites.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  expect(await paymentCounts()).toEqual({...tipBase,requests:tipBase.requests+1,messages:tipBase.messages+1,envelopes:tipBase.envelopes+1,intents:tipBase.intents+1});
  expect(socket.broadcastToConversation.mock.calls.length).toBe(tipSignals);expect(socket.broadcastToUser.mock.calls.length).toBe(tipUserSignals);
  const tipStable=await paymentCounts();
  // Even exact current row and AEAD cannot prove historical completion identity.
  for(const args of [{bookingId:tipBookingId},{bookingId:alternativeTipBooking},{}]){
   const replay=await tipCall(551,personal,customer,args);
   expect(replay.status).toBe(409);
   expect(replay.body).toMatchObject({code:'tip_completion_replay_unverified',paymentRequestId:tipRow.id,messageId:tipPrimary.id});
  }
  expect((await tipCall(551,personal,customer,{bookingId:tipBookingId,memo:'Changed tip'})).code).toBe('chat_idempotency_conflict');
  expect((await tipCall(551,personal,customer,{bookingId:tipBookingId,amount_cents:126})).status).toBe(409);
  expect((await tipCall(552,personal,helper,{bookingId:tipBookingId})).status).toBe(403);
  expect((await tipCall(552,personal,stranger,{bookingId:tipBookingId})).status).toBe(403);
  expect((await tipCall(552,personal,customer,{bookingId:tipBookingId},{isImpersonated:true})).status).toBe(403);
  expect((await tipCall(null)).status).toBe(400);
  expect((await tipCall(552,personal,customer,{currency:'JPY'})).status).toBe(400);
  expect((await tipCall(552,personal,customer,{currency:'USDX'})).status).toBe(400);
  expect((await tipCall(552,personal,customer,{quoteKind:'helper',quoteId:helperQuote.body.quote.id})).status).toBe(400);
  expect((await tipCall(552,personal,customer,{memo:'[payment_req:fake]'})).status).toBe(400);
  expect((await tipCall(552,personal,customer,{bookingId:businessTipBookingId})).status).toBe(404);
  await q("UPDATE booking_requests SET status='pending' WHERE id=$1",[tipBookingId]);
  expect((await tipCall(552,personal,customer,{bookingId:tipBookingId})).status).toBe(409);
  await q("UPDATE booking_requests SET status='completed',helper_id=$2 WHERE id=$1",[tipBookingId,stranger]);
  expect((await tipCall(552,personal,customer,{bookingId:tipBookingId})).status).toBe(409);
  await q('UPDATE booking_requests SET helper_id=$2 WHERE id=$1',[tipBookingId,helper]);
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',['corrupt',tipPrimary.id]);
  expect((await tipCall(551,personal,customer,{bookingId:tipBookingId})).code).toBe('chat_idempotency_conflict');
  await q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[tipPrimary.content_encrypted,tipPrimary.id]);
  await q('UPDATE chat_payment_requests SET message_id=NULL WHERE id=$1',[tipRow.id]);
  expect((await tipCall(551)).code).toBe('chat_idempotency_conflict');
  await q("UPDATE chat_payment_requests SET message_id=$2,expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[tipRow.id,tipPrimary.id]);
  expect((await tipCall(551)).status).toBe(410);
  await q("UPDATE chat_payment_requests SET expires_at=$2,status='paid' WHERE id=$1",[tipRow.id,tipRow.expires_at]);
  expect((await tipCall(551)).status).toBe(409);
  await q("UPDATE chat_payment_requests SET status='open' WHERE id=$1",[tipRow.id]);
  expect(await paymentCounts()).toEqual(tipStable);
  tipEnv={};expect((await tipCall(553,personal,customer,{bookingId:tipBookingId})).status).toBe(503);tipEnv=env;
  for(const [table,constraint,expression] of [
   ['chat_payment_requests','fixture_tip_domain_deny','false'],['messages','fixture_tip_original_deny','false'],
   ['message_content_envelopes','fixture_tip_shadow_deny','false'],['message_notification_outbox','fixture_tip_intent_deny','false'],
   ['chat_payment_requests','fixture_tip_link_deny','message_id IS NULL']
  ]){
   await q(`ALTER TABLE ${table} ADD CONSTRAINT ${constraint} CHECK(${expression}) NOT VALID`);
   expect((await tipCall(553,personal,customer,{bookingId:tipBookingId})).status).toBe(500);
   await q(`ALTER TABLE ${table} DROP CONSTRAINT ${constraint}`);
  }
  const completeLock=await ownerPool.connect();
  try{
   await completeLock.query('BEGIN');await completeLock.query("UPDATE booking_requests SET status='pending' WHERE id=$1",[tipBookingId]);
   expect((await tipCall(553,personal,customer,{bookingId:tipBookingId})).status).toBe(503);
  }finally{await completeLock.query('ROLLBACK');completeLock.release();}
  expect(await paymentCounts()).toEqual(tipStable);
  const tipConcurrent=await Promise.all([tipCall(554,personal,customer,{bookingId:tipBookingId}),tipCall(554,personal,customer,{bookingId:tipBookingId})]);
  expect(tipConcurrent.map(r=>r.status).sort()).toEqual([201,409]);
  expect(tipConcurrent.find(r=>r.status===409).code).toBe('tip_completion_replay_unverified');
  const jobTip=await tipCall(555,tipJobConv,customer);
  expect(jobTip.status).toBe(201);
  expect((await tipCall(556,foreignTipJobConv,customer)).status).toBe(409);
  expect((await tipCall(556,businessJobConv,customer)).status).toBe(409);
  const businessTip=await tipCall(557,linked,customer,{bookingId:businessTipBookingId,businessId:999});
  expect(businessTip.status).toBe(201);
  expect(businessTip.body.paymentRequest).toMatchObject({requestType:'tip',business_id:'4',helper_id:agent,currency:'HTG',status:'open'});
  expect((await q('SELECT recipient_id FROM message_notification_outbox WHERE message_id=$1 ORDER BY recipient_id',[businessTip.body.message.id])).rows.map(r=>r.recipient_id)).toEqual([agent,owner].sort());
  await q("UPDATE business_members SET status='inactive' WHERE business_id=4 AND member_id=$1",[agent]);
  expect((await tipCall(558,linked,customer,{bookingId:businessTipBookingId})).status).toBe(403);
  await q("UPDATE business_members SET status='active' WHERE business_id=4 AND member_id=$1",[agent]);
  expect(await quoteSettlements()).toEqual(tipMoneyBefore);
  expect((await paymentCounts()).proofs).toBe(tipBase.proofs);
  expect((await paymentCounts()).refunds).toBe(tipBase.refunds);
  expect(socket.broadcastToConversation.mock.calls.length).toBe(tipSignals);expect(socket.broadcastToUser.mock.calls.length).toBe(tipUserSignals);
  primarySpy.mockRestore();primarySpy=null;replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;
  // OFF actual historical tip row/body separate and loose same-key acknowledgement.
  await q('ALTER TABLE businesses ADD COLUMN is_primary boolean DEFAULT false');
  const legacyTip=await tipCall(559,personal,customer,{bookingId:tipBookingId});
  expect(legacyTip.status).toBe(201);
  expect((await q('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[legacyTip.body.message.id])).rows[0].n).toBe(0);
  expect((await tipCall(559,personal,customer,{bookingId:alternativeTipBooking,memo:'Changed old memo'})).status).toBe(200);
  primary.STAGE_PRIMARY_MESSAGES=true;
  replaySpy=jest.spyOn(primary,'verifyExistingPrimaryReplayShadow').mockImplementation((client,row)=>supportVerify(client,row,env));
  expect((await tipCall(559,personal,customer,{bookingId:tipBookingId})).code).toBe('chat_idempotency_conflict');
  replaySpy.mockRestore();replaySpy=null;primary.STAGE_PRIMARY_MESSAGES=false;
  checkpoint('scoped direct and Hub writer-only cohort');
  const canonical=canonicalPolicy;
  expect(canonical.STAGE_CANONICAL_PRIMARY_TEXT).toBe(false);
  canonical.STAGE_CANONICAL_PRIMARY_TEXT=sourceCanonicalStage;
  expect(canonical.STAGE_CANONICAL_PRIMARY_TEXT).toBe(true);
  expect(primary.STAGE_PRIMARY_MESSAGES).toBe(false);expect(primary.READ_PRIMARY_MESSAGES).toBe(false);
  const copyDirect=id(570),copyLinked=id(571),copyWorkspace=id(572);
  await q(`INSERT INTO conversations(id,customer_id,helper_id,business_id,status)
    VALUES($1,$3,$4,NULL,'active'),($2,$3,$5,4,'active')`,[copyDirect,copyLinked,customer,helper,owner]);
  await q(`INSERT INTO business_conversations(id,customer_id,business_id,conversation_type,status,legacy_conversation_id,assigned_to_user_id)
    VALUES($1,$2,4,'customer','active',$3,$4)`,[copyWorkspace,customer,copyLinked,agent]);
  await q('UPDATE msg_notify_away_settings SET away=false; UPDATE msg_notify_dnd_schedule SET enabled=false');
  // The actual selected source, actual encryption helper and keyring run
  // without stage/helper interception. Only ephemeral synthetic keys are
  // supplied to this disposable process; no operational credentials.
  expect(primary.insertMessage).toBe(actualInsert);
  expect(primary.verifyExistingPrimaryReplayShadow).toBe(supportVerify);
  Object.assign(process.env,env);
  const copiedDirect=(key,body='Scoped private direct',extra={})=>sendDirect(id(key),body,{conv:copyDirect,...extra});
  const copiedHub=(key,body='Scoped private Hub',extra={})=>sendHub(id(key),body,{conv:copyWorkspace,...extra});
  const scopeAt=writes.length,scopeCommits=commits.length;
  const firstDirect=await copiedDirect(573);expect(firstDirect.statusCode).toBe(201);
  const directWrites=writes.slice(scopeAt);
  expect(directWrites.some(r=>/INSERT INTO message_content_envelopes/i.test(r.sql))).toBe(true);
  expect(directWrites.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(true);
  expect(new Set(directWrites.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  expect(commits.length-scopeCommits).toBe(1);
  const hubAt2=writes.length;
  const firstHub=await copiedHub(574);expect(firstHub.statusCode).toBe(201);
  const hubWritten=writes.slice(hubAt2);
  expect(hubWritten.some(r=>/INSERT INTO message_content_envelopes/i.test(r.sql))).toBe(true);
  expect(hubWritten.some(r=>/INSERT INTO business_messages/i.test(r.sql))).toBe(true);
  expect(hubWritten.some(r=>/INSERT INTO message_notification_outbox/i.test(r.sql))).toBe(true);
  expect(new Set(hubWritten.map(r=>r.role+':'+r.pid+':'+r.xid)).size).toBe(1);
  const getCopy=async key=>(await q(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m
    LEFT JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.client_message_id=$1`,[id(key)])).rows[0];
  const directCopy=await getCopy(573),hubCopy=await getCopy(574);
  expect(primary.decrypt(directCopy,env)).toBe('Scoped private direct');
  expect(primary.decrypt(hubCopy,env)).toBe('Scoped private Hub');
  expect((await q('SELECT content,legacy_message_id FROM business_messages WHERE id=$1',[firstHub.body.id])).rows[0])
    .toEqual({content:'Scoped private Hub',legacy_message_id:hubCopy.id});
  const scopedBaseline=await count();
  expect((await copiedDirect(573)).statusCode).toBe(200);
  expect((await copiedHub(574)).statusCode).toBe(200);
  expect((await copiedDirect(573,'Changed scoped direct')).statusCode).toBe(409);
  expect((await copiedHub(574,'Changed scoped Hub')).statusCode).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[directCopy.id,'corrupt']);
  expect((await copiedDirect(573)).statusCode).toBe(409);
  await q('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[directCopy.id,directCopy.content_encrypted]);
  await q('UPDATE business_messages SET legacy_message_id=$2 WHERE id=$1',[firstHub.body.id,directCopy.id]);
  expect((await copiedHub(574)).statusCode).toBe(409);
  await q('UPDATE business_messages SET legacy_message_id=$2 WHERE id=$1',[firstHub.body.id,hubCopy.id]);
  await q("UPDATE business_members SET status='inactive' WHERE member_id=$1 AND business_id=4",[agent]);
  expect((await copiedHub(575)).statusCode).toBe(503);
  await q("UPDATE business_members SET status='active' WHERE member_id=$1 AND business_id=4",[agent]);
  // Finalized accounts are permanently non-retainable even if the older
  // lifecycle flags are inconsistent or missing. Test both direct parties,
  // the linked Hub recipient/owner, and a delegated current sender.
  for(const [subject,send] of [[customer,copiedDirect],[helper,copiedDirect],
      [customer,copiedHub],[owner,copiedHub],[agent,copiedHub]]){
    await q('UPDATE users SET deletion_finalized_at=NOW() WHERE id=$1',[subject]);
    expect((await send(575)).statusCode).toBe(503);
    await q('UPDATE users SET deletion_finalized_at=NULL WHERE id=$1',[subject]);
  }
  expect(await count()).toEqual(scopedBaseline);
  delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
  expect((await copiedDirect(575)).statusCode).toBe(503);
  expect((await copiedHub(575)).statusCode).toBe(503);
  Object.assign(process.env,env);
  await q("ALTER TABLE message_notification_outbox ADD CONSTRAINT fixture_scoped_outbox CHECK(false) NOT VALID");
  expect((await copiedDirect(575)).statusCode).toBe(500);
  expect((await copiedHub(575)).statusCode).toBe(500);
  await q("ALTER TABLE message_notification_outbox DROP CONSTRAINT fixture_scoped_outbox");
  expect(await count()).toEqual(scopedBaseline);
  const pair=await Promise.all([copiedDirect(576),copiedDirect(576)]);
  expect(pair.map(r=>r.statusCode).sort()).toEqual([200,201]);
  const pairHub=await Promise.all([copiedHub(579),copiedHub(579)]);
  expect(pairHub.map(r=>r.statusCode).sort()).toEqual([200,201]);
  expect((await q('SELECT count(*)::int AS n FROM business_messages WHERE conversation_id=$1 AND client_message_id=$2',[copyWorkspace,id(579)])).rows[0].n).toBe(1);
  // Legacy metadata in the same conversation remains intentionally out of
  // the scoped copy cohort; an old same-value edit invalidates a shadow.
  expect((await copiedDirect(577,'Legacy metadata same thread',{body:{metadata:{kind:'gif'}}})).statusCode).toBe(201);
  expect((await getCopy(577)).content_encrypted).toBeNull();
  await q('UPDATE messages SET content=content WHERE id=$1',[directCopy.id]);
  expect((await getCopy(573)).content_encrypted).toBeNull();
  expect((await copiedDirect(573)).statusCode).toBe(409);
  expect((await q(`SELECT count(*)::int AS total,count(*) FILTER(WHERE e.message_id IS NULL)::int AS missing
    FROM messages m LEFT JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.conversation_id=$1`,[copyDirect])).rows[0]).toEqual({total:3,missing:2});
  canonical.STAGE_CANONICAL_PRIMARY_TEXT=false;
  expect((await copiedDirect(578,'Legacy gate off again')).statusCode).toBe(201);
  expect((await getCopy(578)).content_encrypted).toBeNull();
  expect(primary.STAGE_PRIMARY_MESSAGES).toBe(false);expect(primary.READ_PRIMARY_MESSAGES).toBe(false);
  canonical.STAGE_CANONICAL_PRIMARY_TEXT=sourceCanonicalStage;
  checkpoint('immutable personal direct strict cohort');
  {
  // Separate staged DDL only after every earlier legacy/stage regression.
  await q(`ALTER TABLE messages ADD COLUMN read_at timestamptz,ADD COLUMN delivered_at timestamptz,
    ADD COLUMN source_language text,ADD COLUMN detected_language text,ADD COLUMN translation_cache_key text;
    CREATE TABLE message_reactions(message_id uuid,user_id uuid,reaction text);
    CREATE TABLE conversation_pins(user_id uuid,conversation_key text);
    CREATE TABLE conversation_stars(user_id uuid,conversation_key text);
    ALTER TABLE jobs ADD COLUMN title text;
    GRANT SELECT ON message_reactions,conversation_pins,conversation_stars TO caller_writer;
    GRANT UPDATE(is_read,read_at,delivered_at) ON messages TO caller_writer`);
  // Use the actual landed per-user star DDL, not a permissive test stub.
  const starsMigration=migration('20261207141000_msg_slice_b_thread_reading.sql');
  const starsStart=starsMigration.indexOf('CREATE TABLE IF NOT EXISTS message_stars (');
  const starsEnd=starsMigration.indexOf(';',starsMigration.indexOf('ON message_stars(message_id)',starsStart))+1;
  expect(starsStart).toBeGreaterThanOrEqual(0);expect(starsEnd).toBeGreaterThan(starsStart);
  await q(starsMigration.slice(starsStart,starsEnd));
  await q('GRANT SELECT,INSERT,DELETE ON message_stars TO caller_writer');
  await q(fs.readFileSync(path.join(__dirname,'../staging/personal-direct-strict-cohort/schema.sql'),'utf8'));
  await q('GRANT SELECT ON personal_direct_strict_cohorts TO caller_writer');
  const strictConv=id(580),strictBad=id(581),strictOld=id(582),strictLegacy=id(583),strictDeparture=id(595),strictLarge=id(596);
  const messagingKey=ring.keyringStatus(env).activeKeyIds.messaging;
  const seed={id:strictOld,conversation_id:strictConv,sender_id:helper,message_type:'text',client_message_id:id(584),content:'Synthetic retained strict history %_\\ CAFÉ'};
  await q("INSERT INTO conversations(id,customer_id,helper_id,status) VALUES($1,$3,$4,'active'),($2,$3,$4,'active'),($5,$3,$4,'active'),($6,$3,$4,'active'),($7,$3,$4,'active')",[strictConv,strictBad,customer,helper,strictLegacy,strictDeparture,strictLarge]);
  await q('INSERT INTO messages(id,conversation_id,sender_id,message_type,client_message_id,content) VALUES($1,$2,$3,$4,$5,$6)',[seed.id,seed.conversation_id,seed.sender_id,seed.message_type,seed.client_message_id,seed.content]);
  const seededCipher=primary.seal(seed,env);
  await q('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[seed.id,seededCipher]);
  const {rows:[legacyStar]}=await q('INSERT INTO messages(conversation_id,sender_id,content) VALUES($1,$2,$3) RETURNING id',[strictLegacy,helper,'Legacy visible preview fixture']);
  // Enrollment requires owner transaction locking parent and authenticating
  // every existing exact body/cipher. No production enrollment callable.
  const enrollment=await ownerPool.connect();
  try{
   await enrollment.query('BEGIN');
   await enrollment.query('SELECT id FROM conversations WHERE id=$1 FOR UPDATE',[strictConv]);
   const {rows:corpus}=await enrollment.query('SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.conversation_id=$1',[strictConv]);
   expect(corpus).toHaveLength(1);expect(primary.decrypt(corpus[0],env)).toBe(seed.content);
   expect(corpus[0].content_encrypted.split('.')[1]).toBe(messagingKey);
   await enrollment.query('INSERT INTO personal_direct_strict_cohorts(conversation_id,customer_id,helper_id,generation,messaging_key_id) VALUES($1,$2,$3,$4,$5),($6,$2,$3,$7,$5),($8,$2,$3,$9,$5)',[strictConv,customer,helper,id(590),messagingKey,strictBad,id(591),strictLarge,id(597)]);
   await enrollment.query('COMMIT');
  }finally{enrollment.release();}
  await expect(writerPool.query('INSERT INTO personal_direct_strict_cohorts(conversation_id,customer_id,helper_id,generation,messaging_key_id) VALUES($1,$2,$3,$4,$5)',[strictLegacy,customer,helper,id(592),messagingKey])).rejects.toMatchObject({code:'42501'});
  await expect(q('INSERT INTO personal_direct_strict_cohorts(conversation_id,customer_id,helper_id,generation,messaging_key_id) VALUES($1,$2,$3,$4,$5)',[copyDirect,customer,helper,id(593),messagingKey])).rejects.toMatchObject({code:'23514'});
  await expect(q('UPDATE personal_direct_strict_cohorts SET helper_id=$2 WHERE conversation_id=$1',[strictConv,stranger])).rejects.toMatchObject({code:'23514'});
  await expect(q('DELETE FROM personal_direct_strict_cohorts WHERE conversation_id=$1',[strictConv])).rejects.toMatchObject({code:'23514'});
  await expect(q('UPDATE conversations SET helper_id=$2 WHERE id=$1',[strictConv,stranger])).rejects.toMatchObject({code:'23514'});
  await expect(writerPool.query('INSERT INTO msg_conversation_leaves(conversation_id,user_id) VALUES($1,$2)',[strictConv,helper])).rejects.toMatchObject({code:'23514'});
  await q('INSERT INTO msg_conversation_leaves(conversation_id,user_id) VALUES($1,$2)',[strictDeparture,helper]);
  // Empty otherwise eligible personal thread is denied solely due to a pre-existing departure.
  await expect(q('INSERT INTO personal_direct_strict_cohorts(conversation_id,customer_id,helper_id,generation,messaging_key_id) VALUES($1,$2,$3,$4,$5)',[strictDeparture,customer,helper,id(594),messagingKey])).rejects.toMatchObject({code:'23514'});
  await expect(writerPool.query('INSERT INTO messages(conversation_id,sender_id,content,client_message_id) VALUES($1,$2,$3,$4)',[strictConv,customer,'Old writer no envelope',id(585)])).rejects.toMatchObject({code:'23514'});
  await expect(q('UPDATE business_conversations SET legacy_conversation_id=$2 WHERE id=$1',[thread,strictConv])).rejects.toMatchObject({code:'23514'});
  const {rows:[scheduleProof]}=await q('SELECT id FROM scheduled_messages LIMIT 1');
  expect(scheduleProof).toBeDefined();
  await expect(q('UPDATE scheduled_messages SET conversation_id=$2 WHERE id=$1',[scheduleProof.id,strictConv])).rejects.toMatchObject({code:'23514'});
  await expect(q('UPDATE messages SET content=content WHERE id=$1',[seed.id])).rejects.toMatchObject({code:'23514'});
  await expect(q('UPDATE messages SET conversation_id=$2 WHERE id=$1',[seed.id,strictLegacy])).rejects.toMatchObject({code:'23514'});
  await expect(q('DELETE FROM message_content_envelopes WHERE message_id=$1',[seed.id])).rejects.toMatchObject({code:'23514'});
  await expect(q('DELETE FROM messages WHERE id=$1',[seed.id])).rejects.toMatchObject({code:'23514'});
  // Actual mounted Express controller with disposable restricted PG role
  // and synthetic authenticated actor injection (not production auth).
  // Use native Node resolution for the actual installed server dependency
  // tree; no Jest replacement of Express or Supertest.
  const loadedServerRoot=path.dirname(fs.realpathSync(path.join(__dirname,'../node_modules')));
  const nativeRequire=process.getBuiltinModule('module').createRequire(path.join(loadedServerRoot,'package.json'));
  const express=nativeRequire('express'),request=nativeRequire('supertest');
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:req.headers['x-fixture-actor'],first_name:'Synthetic',last_name:'Actor'};req.isImpersonated=req.headers['x-fixture-impersonated']==='true';next();});
  app.get('/threads',direct.getConversations);app.get('/threads-archived',direct.getArchivedConversations);
  app.get('/threads/:conversationId',direct.getMessages);app.post('/threads/:conversationId',direct.sendMessage);
  app.put('/threads/:conversationId/messages/:messageId',direct.editMessage);app.delete('/threads/:conversationId/messages/:messageId',direct.deleteMessage);
  app.get('/threads/:conversationId/search',direct.searchMessages);app.post('/threads/:conversationId/search',direct.searchMessages);
  app.post('/threads/:conversationId/messages/:messageId/star',direct.starMessage);
  app.delete('/threads/:conversationId/messages/:messageId/star',direct.unstarMessage);
  app.get('/threads/:conversationId/stars',direct.listStarredMessages);
  app.get('/stars',direct.listAllStarredMessages);
  app.use((error,req,res,next)=>res.status(error.status||500).json({code:error.code,error:error.status?error.message:'Fixture failed'}));
  const mounted=request(app),url='/threads/'+strictConv;
  const scopedSend=(actor,key,content,extra={})=>mounted.post(url).set('x-fixture-actor',actor).send({clientMessageId:id(key),content,...extra});
  strictCohort.STAGE_PERSONAL_DIRECT_STRICT_COHORT=true;
  const beforeStrict=await count(),socketBefore=socket.broadcastToConversation.mock.calls.length,userSocketBefore=socket.broadcastToUser.mock.calls.length;
  // Parent or retained participant mutation races cannot admit a page
  // or a write in a different snapshot. Contention is a retryable denial.
  const competing=await ownerPool.connect();
  try{
   for(const sql of ['SELECT id FROM conversations WHERE id=$1 FOR UPDATE','SELECT id FROM users WHERE id=$1 FOR UPDATE']){
    await competing.query('BEGIN');
    await competing.query(sql,[sql.includes('conversations')?strictConv:helper]);
    if(sql.includes('conversations'))await expect(writerPool.query('INSERT INTO msg_conversation_leaves(conversation_id,user_id) VALUES($1,$2)',[strictConv,customer])).rejects.toMatchObject({code:'55P03'});
    expect((await mounted.get(url).set('x-fixture-actor',customer)).status).toBe(503);
    expect((await mounted.post(url+'/messages/'+seed.id+'/star').set('x-fixture-actor',customer)).status).toBe(503);
    expect((await mounted.get(url+'/search?q=secret').set('x-fixture-actor',customer)).status).toBe(503);
    expect((await scopedSend(customer,585,'Strict scoped send')).status).toBe(503);
    await competing.query('ROLLBACK');
   }
  }finally{await competing.query('ROLLBACK').catch(()=>{});competing.release();}
  expect(await count()).toEqual(beforeStrict);
  const ownerProbe=await ownerPool.connect();
  try{await ownerProbe.query('BEGIN');
   await expect(strictCohort.lockScope(ownerProbe,strictConv,{user:{id:customer}})).rejects.toMatchObject({status:503});
   await ownerProbe.query('ROLLBACK');
  }finally{await ownerProbe.query('ROLLBACK').catch(()=>{});ownerProbe.release();}
  // Actual broad inbox routes retain access to enrolled threads but never
  // project a plaintext body or send a sidecar. Legacy previews unchanged.
  const activeInbox=await mounted.get('/threads?limit=100').set('x-fixture-actor',customer);
  expect(activeInbox.status).toBe(200);
  expect(activeInbox.body.conversations.find(r=>r.id===strictConv)).toMatchObject({last_message:null});
  expect(activeInbox.body.conversations.find(r=>r.id===strictLegacy)).toMatchObject({last_message:'Legacy visible preview fixture'});
  expect(JSON.stringify(activeInbox.body)).not.toContain(seed.content);
  expect(JSON.stringify(activeInbox.body)).not.toContain(seededCipher);
  const foreignInbox=await mounted.get('/threads?limit=100').set('x-fixture-actor',stranger);
  expect(foreignInbox.status).toBe(200);expect(foreignInbox.body.conversations.some(r=>r.id===strictConv)).toBe(false);
  const impersonatedInbox=await mounted.get('/threads?limit=100').set('x-fixture-actor',customer).set('x-fixture-impersonated','true');
  expect(impersonatedInbox.status).toBe(200);expect(impersonatedInbox.body.conversations.some(r=>r.id===strictConv)).toBe(false);
  await q("UPDATE conversations SET status='archived',archived_at=NOW() WHERE id IN($1,$2)",[strictConv,strictLegacy]);
  const archivedInbox=await mounted.get('/threads-archived?limit=100').set('x-fixture-actor',customer);
  expect(archivedInbox.status).toBe(200);expect(archivedInbox.body.archived.find(r=>r.id===strictConv)).toMatchObject({last_message:null});
  expect(archivedInbox.body.archived.find(r=>r.id===strictLegacy)).toMatchObject({last_message:'Legacy visible preview fixture'});
  expect(JSON.stringify(archivedInbox.body)).not.toContain(seed.content);
  const impersonatedArchive=await mounted.get('/threads-archived?limit=100').set('x-fixture-actor',customer).set('x-fixture-impersonated','true');
  expect(impersonatedArchive.status).toBe(200);expect(impersonatedArchive.body.total).toBe(archivedInbox.body.total-1);
  expect(impersonatedArchive.body.archived.some(r=>r.id===strictConv)).toBe(false);
  await q("UPDATE conversations SET status='active',archived_at=NULL WHERE id IN($1,$2)",[strictConv,strictLegacy]);
  // Actual authorized star toggles and strict starred reads. Existing
  // ordinary thread previews still use their legacy DTO; enrolled rows
  // only appear after authenticated, same-parent, current actor scope.
  const starUrl=url+'/messages/'+seed.id+'/star',starList=url+'/stars';
  expect((await mounted.post(starUrl).set('x-fixture-actor',stranger)).status).toBe(403);
  expect((await mounted.post(starUrl).set('x-fixture-actor',customer).set('x-fixture-impersonated','true')).status).toBe(403);
  expect((await mounted.post(url+'/messages/'+legacyStar.id+'/star').set('x-fixture-actor',customer)).status).toBe(404);
  expect((await mounted.delete(url+'/messages/'+legacyStar.id+'/star').set('x-fixture-actor',customer)).status).toBe(404);
  expect((await mounted.post(starUrl).set('x-fixture-actor',customer)).status).toBe(201);
  expect((await mounted.post(starUrl).set('x-fixture-actor',customer)).status).toBe(201);
  expect((await q('SELECT count(*)::int n FROM message_stars WHERE message_id=$1 AND user_id=$2',[seed.id,customer])).rows[0].n).toBe(1);
  const legacyStarUrl='/threads/'+strictLegacy+'/messages/'+legacyStar.id+'/star';
  expect((await mounted.post(legacyStarUrl).set('x-fixture-actor',customer)).status).toBe(201);
  const starSqlAt=transactionsSql.length;
  const ownStars=await mounted.get(starList).set('x-fixture-actor',customer);
  expect(ownStars.status).toBe(200);expect(ownStars.body).toHaveLength(1);
  expect(ownStars.body[0]).toMatchObject({id:seed.id,content:seed.content,starred_by_me:true});
  expect(JSON.stringify(ownStars.body)).not.toContain('_body_');expect(JSON.stringify(ownStars.body)).not.toContain(seededCipher);
  const globalStars=await mounted.get('/stars').set('x-fixture-actor',customer);
  expect(globalStars.status).toBe(200);
  expect(globalStars.body.map(r=>[r.id,r.content]).sort()).toEqual([[seed.id,seed.content],[legacyStar.id,'Legacy visible preview fixture']].sort());
  expect(globalStars.body.every(r=>Object.keys(r).sort().join(',')==='content,conversation_id,created_at,id,sender_id,sender_name,starred_at,starred_by_me')).toBe(true);
  expect(JSON.stringify(globalStars.body)).not.toContain('_personal_strict_enrolled');
  expect(JSON.stringify(globalStars.body)).not.toContain(seededCipher);
  const starSql=transactionsSql.slice(starSqlAt).filter(sql=>sql.includes('message_content_envelopes')&&sql.includes('FROM message_stars s'));
  expect(starSql).toHaveLength(2);
  for(const sql of starSql)expect(sql).not.toMatch(/\bm\.(?:content|content_tsv)\b/);
  const genericStarSql=transactionsSql.slice(starSqlAt).find(sql=>sql.includes('_personal_strict_enrolled'));
  expect(genericStarSql).toContain('THEN NULL::text ELSE m.content END');
  expect((await mounted.get(starList).set('x-fixture-actor',helper)).body).toEqual([]);
  expect((await mounted.get(starList).set('x-fixture-actor',stranger)).status).toBe(403);
  // Even manually forged metadata cannot turn a nonparticipant into a reader.
  await q('INSERT INTO message_stars(message_id,user_id) VALUES($1,$2)',[seed.id,stranger]);
  expect((await mounted.get('/stars').set('x-fixture-actor',stranger)).body).toEqual([]);
  expect((await mounted.get('/stars').set('x-fixture-actor',customer).set('x-fixture-impersonated','true')).body.map(r=>r.id)).toEqual([legacyStar.id]);
  expect((await mounted.delete(starUrl).set('x-fixture-actor',helper)).status).toBe(200);
  // The existing idempotent unmarked endpoint cannot delete this marked
  // thread's star by substituting a different accessible conversation id.
  expect((await mounted.delete('/threads/'+strictLegacy+'/messages/'+seed.id+'/star').set('x-fixture-actor',customer)).status).toBe(200);
  expect((await q('SELECT count(*)::int n FROM message_stars WHERE message_id=$1 AND user_id=$2',[seed.id,customer])).rows[0].n).toBe(1);
  expect((await mounted.delete(starUrl).set('x-fixture-actor',customer)).status).toBe(200);
  expect((await mounted.get(starList).set('x-fixture-actor',customer)).body).toEqual([]);
  expect((await mounted.post(starUrl).set('x-fixture-actor',customer)).status).toBe(201);
  expect((await q('SELECT is_read,delivered_at FROM messages WHERE id=$1',[seed.id])).rows[0]).toEqual({is_read:false,delivered_at:null});
  const strictReadAt=transactionsSql.length;
  const read1=await mounted.get(url+'?mark_read=true').set('x-fixture-actor',customer);
  expect(read1.status).toBe(200);expect(read1.body).toHaveLength(1);expect(read1.body[0]).toMatchObject({id:seed.id,content:seed.content,is_read:true,reply_to:null});
  expect(JSON.stringify(read1.body)).not.toContain('_body_');expect(JSON.stringify(read1.body)).not.toContain(seededCipher);
  const strictReadSql=transactionsSql.slice(strictReadAt).find(sql=>sql.includes('message_content_envelopes')&&sql.includes('ORDER BY m.created_at'));
  expect(strictReadSql).toBeDefined();
  const equalityProjection="pg_catalog.sha256($5::bytea || pg_catalog.convert_to(m.content,'UTF8')) AS _body_pre_retirement_digest";
  expect(strictReadSql).toContain(equalityProjection);
  expect(strictReadSql.replace(equalityProjection,'')).not.toMatch(/\bm\.(?:content|content_tsv)\b/);
  // Same exact cursor route uses its separate challenge parameter.
  const cursorAt=transactionsSql.length;
  expect((await mounted.get(url+'?order=desc&beforeMessageId='+seed.id).set('x-fixture-actor',customer)).status).toBe(200);
  expect(transactionsSql.slice(cursorAt).some(sql=>sql.includes("pg_catalog.sha256($6::bytea || pg_catalog.convert_to(m.content,'UTF8'))"))).toBe(true);

  expect((await mounted.get(url).set('x-fixture-actor',stranger)).status).toBe(403);
  expect((await scopedSend(customer,585,'Strict scoped send')).status).toBe(201);
  expect((await scopedSend(customer,585,'Strict scoped send')).status).toBe(200);
  expect((await scopedSend(customer,585,'Changed retry')).status).toBe(409);
  expect((await scopedSend(customer,586,'Unsupported reply',{replyToMessageId:seed.id})).status).toBe(503);
  expect((await scopedSend(stranger,586,'Foreign actor')).status).toBe(403);
  expect((await mounted.put(url+'/messages/'+seed.id).set('x-fixture-actor',helper).send({content:'Edit must refuse'})).status).toBe(503);
  expect((await mounted.delete(url+'/messages/'+seed.id).set('x-fixture-actor',helper)).status).toBe(503);
  // Exact current marked corpus; no raw ILIKE/FTS, no query string
  // bound to SQL. Literal wildcard characters and Unicode case-folding
  // match only authenticated content, not any alternate wildcard rows.
  const searchAt=transactionsSql.length;
  const search=(filters={},actor=customer,threadId=strictConv)=>mounted.post('/threads/'+threadId+'/search').set('x-fixture-actor',actor).send(filters);
  const noMatch=await search({q:'Synthetic absent private term'});expect(noMatch.status).toBe(200);expect(noMatch.body).toMatchObject({results:[],total:0,hasMore:false});
  for(const q of ['%','_','%_','\\','café']){
    const found=await search({q});expect(found.status).toBe(200);expect(found.body.total).toBe(1);
    expect(found.body.results[0]).toMatchObject({id:seed.id,content:seed.content,total:'1'});
    expect(JSON.stringify(found.body)).not.toContain('_body_');expect(JSON.stringify(found.body)).not.toContain(seededCipher);
  }
  expect((await search({q:'cafe'})).body.total).toBe(0);
  const firstPage=await search({q:'STRICT',limit:1});expect(firstPage.status).toBe(200);expect(firstPage.body).toMatchObject({total:2,limit:1,offset:0,hasMore:true});
  const secondPage=await search({q:'STRICT',limit:1,offset:1});expect(secondPage.body).toMatchObject({total:2,offset:1,hasMore:false});
  expect(new Set([...firstPage.body.results,...secondPage.body.results].map(r=>r.id)).size).toBe(2);
  expect((await search({q:'STRICT',limit:1,offset:10})).body).toMatchObject({results:[],total:2,hasMore:false});
  expect((await search({q:'strict',sender:'me'})).body.results.map(r=>r.content)).toEqual(['Strict scoped send']);
  expect((await search({q:'strict',sender:'helper'})).body.results.map(r=>r.id)).toEqual([seed.id]);
  expect((await search({has_attachment:'true'})).body).toMatchObject({results:[],total:0});
  expect((await search({date_from:'2026-02-31'})).status).toBe(400);
  expect((await search({limit:-1})).status).toBe(400);
  expect((await search({q:'secret'},stranger)).status).toBe(403);
  const legacyGetBlocked=await mounted.get(url+'/search?q=secret').set('x-fixture-actor',customer);
  expect(legacyGetBlocked.status).toBe(405);expect(legacyGetBlocked.headers.allow).toBe('POST');
  expect((await mounted.get(url+'/search?q=secret').set('x-fixture-actor',customer).set('x-fixture-impersonated','true')).status).toBe(403);
  const searchedSql=transactionsSql.slice(searchAt);
  expect(searchedSql.filter(sql=>sql.includes('message_content_envelopes')).every(sql=>!/\bm\.(?:content|content_tsv)\b/.test(sql)&&!/ILIKE|tsquery/i.test(sql))).toBe(true);
  expect(JSON.stringify(transactionParams.slice(searchAt))).not.toContain('Synthetic absent private term');
  // Legacy unmarked thread still uses the original literal SQL predicate,
  // without introducing a scoped plaintext projection for marked rows.
  const ordinarySearch=await search({q:'Legacy visible'},customer,strictLegacy);expect(ordinarySearch.status).toBe(200);
  expect(ordinarySearch.body.results.map(r=>r.content)).toEqual(['Legacy visible preview fixture']);

  const {rows:[intent]}=await q('SELECT payload,recipient_id FROM message_notification_outbox WHERE conversation_id=$1',[strictConv]);
  expect(intent.recipient_id).toBe(helper);expect(intent.payload).toMatchObject({body:'New message',senderName:'OxSteed'});
  expect(JSON.stringify(intent.payload)).not.toContain('Strict scoped send');
  expect(await count()).toEqual({...beforeStrict,messages:beforeStrict.messages+1,envelopes:beforeStrict.envelopes+1,intents:beforeStrict.intents+1});
  expect(socket.broadcastToConversation.mock.calls.length).toBe(socketBefore);
  expect(socket.broadcastToUser.mock.calls.length).toBe(userSocketBefore);
  const read2=await mounted.get(url+'?order=desc&limit=1').set('x-fixture-actor',helper);
  expect(read2.status).toBe(200);expect(read2.body[0].content).toBe('Strict scoped send');
  const strictRow=await getCopy(585);expect(primary.decrypt(strictRow,env)).toBe('Strict scoped send');
  await expect(q("UPDATE message_notification_outbox SET payload=jsonb_set(payload,'{body}','\"leaked preview\"') WHERE conversation_id=$1",[strictConv])).rejects.toMatchObject({code:'23514'});
  // Structural shape and correct current key/AAD still do not prove
  // equality to the retained original. Insert a real valid ciphertext for
  // different text on the exact same message identity, from restricted role.
  const divergent={id:id(79903),conversation_id:strictBad,sender_id:helper,message_type:'text',
    client_message_id:id(79904),content:'Synthetic different authenticated text'};
  const divergence=await writerPool.connect();
  try{
   await divergence.query('BEGIN');
   const good={...divergent,id:id(79901),client_message_id:id(79902),content:'Synthetic valid paired sibling'};
   await divergence.query('INSERT INTO messages(id,conversation_id,sender_id,content,client_message_id) VALUES($1,$2,$3,$4,$5)',
     [good.id,good.conversation_id,good.sender_id,good.content,good.client_message_id]);
   await divergence.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[good.id,primary.seal(good,env)]);
   await divergence.query('INSERT INTO messages(id,conversation_id,sender_id,content,client_message_id) VALUES($1,$2,$3,$4,$5)',
      [divergent.id,divergent.conversation_id,divergent.sender_id,'Synthetic retained different original',divergent.client_message_id]);
   const cipher=primary.seal(divergent,env);
   expect(primary.decrypt({...divergent,content_encrypted:cipher,encryption_version:2},env)).toBe(divergent.content);
   await divergence.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[divergent.id,cipher]);
   await divergence.query('COMMIT');
  }finally{divergence.release();}
  const mismatchPage=await mounted.get('/threads/'+strictBad+'?mark_read=true').set('x-fixture-actor',customer);
  expect(mismatchPage.status).toBe(503);
  expect(JSON.stringify(mismatchPage.body)).not.toContain('Synthetic retained different original');
  expect(JSON.stringify(mismatchPage.body)).not.toContain(divergent.content);
  expect(JSON.stringify(mismatchPage.body)).not.toContain('_body_pre_retirement_digest');
  expect(JSON.stringify(mismatchPage.body)).not.toContain('Synthetic valid paired sibling');
  expect((await q('SELECT is_read,delivered_at FROM messages WHERE id=ANY($1::uuid[]) ORDER BY id',[[divergent.id,id(79901)]])).rows).toEqual([{is_read:false,delivered_at:null},{is_read:false,delivered_at:null}]);
  // Structural shape alone cannot authenticate a forged but syntactically
  // valid shadow; strict route refuses the entire page and stamps nothing.
  const forged=await writerPool.connect();
  try{
   await forged.query('BEGIN');
   await forged.query('INSERT INTO messages(id,conversation_id,sender_id,content,client_message_id) VALUES($1,$2,$3,$4,$5)',[id(587),strictBad,helper,'Forged raw body',id(588)]);
   await forged.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[id(587),seededCipher]);
   await forged.query('COMMIT');
  }finally{forged.release();}
  const failPage=await mounted.get('/threads/'+strictBad+'?mark_read=true').set('x-fixture-actor',customer);
  expect(failPage.status).toBe(503);expect(JSON.stringify(failPage.body)).not.toContain('Forged raw body');
  expect((await q('SELECT is_read,delivered_at FROM messages WHERE id=$1',[id(587)])).rows[0]).toEqual({is_read:false,delivered_at:null});
  // A corrupt nonmatching candidate still refuses the complete scoped
  // search rather than silently returning no results.
  const corruptSearch=await search({q:'unrelated term'},customer,strictBad);
  expect(corruptSearch.status).toBe(503);expect(JSON.stringify(corruptSearch.body)).not.toContain('Forged raw body');
  const corruptStarUrl='/threads/'+strictBad+'/messages/'+id(587)+'/star';
  expect((await mounted.post(corruptStarUrl).set('x-fixture-actor',customer)).status).toBe(503);
  await q('INSERT INTO message_stars(message_id,user_id) VALUES($1,$2)',[id(587),customer]);
  const corruptStars=await mounted.get('/threads/'+strictBad+'/stars').set('x-fixture-actor',customer);
  expect(corruptStars.status).toBe(503);expect(JSON.stringify(corruptStars.body)).not.toContain('Forged raw body');
  const corruptGlobal=await mounted.get('/stars').set('x-fixture-actor',customer);
  expect(corruptGlobal.status).toBe(503);expect(JSON.stringify(corruptGlobal.body)).not.toContain('Forged raw body');
  expect(JSON.stringify(corruptGlobal.body)).not.toContain(seed.content);
  expect((await mounted.delete(corruptStarUrl).set('x-fixture-actor',customer)).status).toBe(200);
  expect((await mounted.get('/stars').set('x-fixture-actor',customer)).status).toBe(200);
  // Actual restricted PG rows at the exact scan boundary. All are
  // synthetic authenticated copies; bulk fixture setup does not stand in
  // for actual sender or notification proof (tested earlier).
  async function insertSearchCorpus(start,n,createdAt){
    const rows=Array.from({length:n},(_,i)=>({id:id(70000+start+i),conversation_id:strictLarge,sender_id:helper,
      message_type:'text',client_message_id:id(71000+start+i),content:'Bounded synthetic corpus',created_at:createdAt}));
    const shadows=rows.map(row=>({message_id:row.id,content_encrypted:primary.seal(row,env)}));
    const client=await writerPool.connect();
    try{
      await client.query('BEGIN');
      await client.query(`INSERT INTO messages(id,conversation_id,sender_id,message_type,client_message_id,content,created_at)
        SELECT id,conversation_id,sender_id,message_type,client_message_id,content,created_at FROM jsonb_to_recordset($1::jsonb)
        AS x(id uuid,conversation_id uuid,sender_id uuid,message_type text,client_message_id uuid,content text,created_at timestamptz)`,[JSON.stringify(rows)]);
      await client.query(`INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version)
        SELECT message_id,content_encrypted,2 FROM jsonb_to_recordset($1::jsonb) AS x(message_id uuid,content_encrypted text)`,[JSON.stringify(shadows)]);
      await client.query('COMMIT');
    }catch(err){await client.query('ROLLBACK');throw err;}finally{client.release();}
  }
  // Use the database's calendar-day semantics (same as legacy search),
  // rather than assuming host/test PostgreSQL timezone is UTC.
  const {rows:[searchClock]}=await q("SELECT '2026-01-01'::timestamptz+interval '12 hours' AS first,'2026-01-02'::timestamptz+interval '12 hours' AS second");
  await insertSearchCorpus(0,250,searchClock.first.toISOString());
  const capped=await search({q:'corpus',limit:1,offset:249},customer,strictLarge);
  expect(capped.status).toBe(200);expect(capped.body).toMatchObject({total:250,offset:249,hasMore:false});
  expect(capped.body.results).toHaveLength(1);
  await insertSearchCorpus(250,1,searchClock.second.toISOString());
  const overCap=await search({q:'absent term'},customer,strictLarge);
  expect(overCap.status).toBe(503);expect(overCap.body).toMatchObject({code:'personal_direct_strict_search_scope_too_large'});
  expect(overCap.body).not.toHaveProperty('results');expect(overCap.body).not.toHaveProperty('total');
  const narrowed=await search({q:'corpus',date_from:'2026-01-02',date_to:'2026-01-02'},customer,strictLarge);
  expect(narrowed.status).toBe(200);expect(narrowed.body).toMatchObject({total:1,hasMore:false});
  expect(narrowed.body.results[0].id).toBe(id(70250));
  expect((await q('SELECT count(*)::int n FROM messages WHERE conversation_id=$1 AND (is_read OR delivered_at IS NOT NULL)',[strictLarge])).rows[0].n).toBe(0);
  expect(socket.broadcastToConversation.mock.calls.length).toBe(socketBefore);
  expect(socket.broadcastToUser.mock.calls.length).toBe(userSocketBefore);
  checkpoint('mixed personal strict subject export');
  const subject=id(71000),peer=id(71001),unrelated=id(71002),otherPeer=id(71003),exportThread=id(71004),exportLegacy=id(71005),otherThread=id(71006);
  await q("INSERT INTO users(id,first_name,last_name,role) SELECT x,'Synthetic','Export','customer' FROM unnest($1::uuid[]) x",[[subject,peer,unrelated,otherPeer]]);
  await q("INSERT INTO conversations(id,customer_id,helper_id,status) VALUES($1,$2,$3,'active'),($4,$2,$3,'active'),($5,$6,$7,'active')",[exportThread,subject,peer,exportLegacy,otherThread,unrelated,otherPeer]);
  const exportRows=[
   {id:id(71010),conversation_id:exportThread,sender_id:subject,message_type:'text',client_message_id:id(71020),content:'Synthetic exported authored text'},
   {id:id(71011),conversation_id:exportThread,sender_id:peer,message_type:'text',client_message_id:id(71021),content:'Synthetic exported received text'},
  ];
  const exportCiphers=exportRows.map(row=>primary.seal(row,env));
  for(const [i,row] of exportRows.entries()){
   await q('INSERT INTO messages(id,conversation_id,sender_id,message_type,client_message_id,content) VALUES($1,$2,$3,$4,$5,$6)',[row.id,row.conversation_id,row.sender_id,row.message_type,row.client_message_id,row.content]);
   await q('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[row.id,exportCiphers[i]]);
  }
  await q('INSERT INTO personal_direct_strict_cohorts(conversation_id,customer_id,helper_id,generation,messaging_key_id) VALUES($1,$2,$3,$4,$5)',[exportThread,subject,peer,id(71030),messagingKey]);
  await q("INSERT INTO messages(id,conversation_id,sender_id,content,message_type,attachments,deleted_at) VALUES($1,$5,$6,'Synthetic legacy text','text','[]',NULL),($2,$5,$7,'','attachment',$10::jsonb,NULL),($3,$5,$6,'Never export deleted','text','[]',NOW()),($4,$8,$9,'Unrelated content','text','[]',NULL)",
    [id(71012),id(71013),id(71014),id(71015),exportLegacy,subject,peer,otherThread,otherPeer,JSON.stringify([{name:'fixture-only'}])]);
  const exportSource=require('../services/primaryMessageSubjectExport');
  expect(exportSource.READ_PERSONAL_STRICT_SUBJECT_EXPORT).toBe(false);
  await expect(exportSource.exportPrimaryMessages(writerPool,subject)).rejects.toMatchObject({code:'primary_message_export_scope_review_required'});
  expect((await exportSource.exportPrimaryMessages(writerPool,unrelated)).map(r=>r.content)).toEqual(['Unrelated content']);
  // Explicit test-only in-memory artifact; the production module remains OFF.
  const NodeModule=require('node:module'),exportFile=require.resolve('../services/primaryMessageSubjectExport');
  const exportCode=fs.readFileSync(exportFile,'utf8');
  function exportVariant(approved){
   const synthetic=new NodeModule(exportFile,module);synthetic.filename=exportFile;synthetic.paths=module.paths;
   const realRequire=NodeModule.createRequire(exportFile);
   synthetic.require=name=>name==='../security/personalDirectStrictCohort'?strictCohort:
     name==='../security/primaryMessageContentEncryption'?primary:realRequire(name);
   synthetic._compile(exportCode.replace('const READ_PERSONAL_STRICT_SUBJECT_EXPORT=false;','const READ_PERSONAL_STRICT_SUBJECT_EXPORT=true;')
    .replace('const PERSONAL_STRICT_SUBJECT_EXPORT_APPROVED=false;',`const PERSONAL_STRICT_SUBJECT_EXPORT_APPROVED=${approved};`),exportFile);
   return synthetic.exports;
  }
  expect(()=>exportVariant(false)).toThrow('personal_strict_export_cutover_not_approved');
  const mixedExport=exportVariant(true);
  expect(exportSource.READ_PERSONAL_STRICT_SUBJECT_EXPORT).toBe(false);
  const expectedExport=['','Synthetic exported authored text','Synthetic exported received text','Synthetic legacy text'].sort();
  for(const actor of [subject,peer]){
   const exported=await mixedExport.exportPrimaryMessages(writerPool,actor);
   expect(exported.map(r=>r.content).sort()).toEqual(expectedExport);
   expect(exported.every(r=>Object.keys(r).sort().join(',')==='business_id,content,conversation_id,created_at,id,receiver_id,sender_id')).toBe(true);
   expect(exported.every(r=>r.sender_id===actor||r.receiver_id===actor)).toBe(true);
  }
  expect((await mixedExport.exportPrimaryMessages(writerPool,unrelated)).map(r=>r.content)).toEqual(['Unrelated content']);
  await expect(mixedExport.exportPrimaryMessages(ownerPool,subject)).rejects.toMatchObject({code:'primary_message_export_unavailable'});
  // Normal post-enrollment mutation is structurally denied. A synthetic
  // preexisting same-key wrong-AAD envelope can pass only structural
  // enrollment checks; independent reader authentication must still deny.
  await expect(q('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[exportCiphers[0],exportRows[1].id])).rejects.toMatchObject({code:'23514'});
  const badSubject=id(71040),badPeer=id(71041),badThread=id(71042),badMessage=id(71043);
  await q("INSERT INTO users(id,first_name,last_name,role) SELECT x,'Synthetic','Bad','customer' FROM unnest($1::uuid[]) x",[[badSubject,badPeer]]);
  await q("INSERT INTO conversations(id,customer_id,helper_id,status) VALUES($1,$2,$3,'active')",[badThread,badSubject,badPeer]);
  await q("INSERT INTO messages(id,conversation_id,sender_id,message_type,client_message_id,content) VALUES($1,$2,$3,'text',$4,'Synthetic wrong AAD')",[badMessage,badThread,badPeer,id(71044)]);
  await q('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[badMessage,exportCiphers[0]]);
  await q('INSERT INTO personal_direct_strict_cohorts(conversation_id,customer_id,helper_id,generation,messaging_key_id) VALUES($1,$2,$3,$4,$5)',[badThread,badSubject,badPeer,id(71045),messagingKey]);
  await expect(mixedExport.exportPrimaryMessages(writerPool,badSubject)).rejects.toMatchObject({code:'primary_message_export_unavailable'});
  const exportContender=await ownerPool.connect();
  try{
   await exportContender.query('BEGIN');await exportContender.query('SELECT id FROM conversations WHERE id=$1 FOR UPDATE',[exportThread]);
   await expect(mixedExport.exportPrimaryMessages(writerPool,subject)).rejects.toMatchObject({code:'primary_message_export_unavailable'});
  }finally{await exportContender.query('ROLLBACK');exportContender.release();}
  // A real competing insert after the metadata plan cannot be silently
  // omitted or appended to a supposedly complete mixed export.
  let exportPlanObserved=false;
  const racingPool={connect:async()=>{
   const c=await writerPool.connect();
   return {release:()=>c.release(),query:async(sql,params)=>{
    const observed=await c.query(sql,params);
    if(!exportPlanObserved&&sql.includes('NULL::text AS content')&&sql.includes('WITH candidates AS MATERIALIZED')){
     exportPlanObserved=true;
     await q("INSERT INTO messages(id,conversation_id,sender_id,content) VALUES($1,$2,$3,'Synthetic racing legacy body')",[id(71016),exportLegacy,subject]);
    }
    return observed;
   }};
  }};
  await expect(mixedExport.exportPrimaryMessages(racingPool,subject)).rejects.toMatchObject({code:'primary_message_export_unavailable'});
  expect(exportPlanObserved).toBe(true);
  await q('DELETE FROM messages WHERE id=$1',[id(71016)]);
  const sourceState=(await q('SELECT content,deleted_at,is_read FROM messages WHERE conversation_id=$1 ORDER BY id',[exportThread])).rows;
  expect(sourceState.map(r=>r.content)).toEqual(exportRows.map(r=>r.content));
  expect(sourceState.every(r=>r.deleted_at===null&&!r.is_read)).toBe(true);
  await q('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[peer]);
  await q("UPDATE messages SET content='[erased]',deleted_at=NOW() WHERE id=$1",[exportRows[1].id]);
  expect((await q('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[exportRows[1].id])).rows[0].n).toBe(0);
  await expect(mixedExport.exportPrimaryMessages(writerPool,subject)).rejects.toMatchObject({code:'primary_message_export_unavailable'});
  expect(socket.broadcastToConversation.mock.calls.length).toBe(socketBefore);
  expect(socket.broadcastToUser.mock.calls.length).toBe(userSocketBefore);
  // Canonical erasure remains possible; read refuses the now non-retained
  // participant. Hard deletion and ordinary body edit remain unavailable.
  await q('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[helper]);
  const {rows:[suppressed]}=await q('SELECT payload,status FROM message_notification_outbox WHERE conversation_id=$1',[strictConv]);
  expect(suppressed.payload).not.toHaveProperty('body');expect(suppressed.payload).not.toHaveProperty('senderName');expect(suppressed.status).toBe('sent');
  await q("UPDATE messages SET content='[erased]',deleted_at=NOW() WHERE id=$1",[seed.id]);
  expect((await q('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[seed.id])).rows[0].n).toBe(0);
  expect((await mounted.get(url).set('x-fixture-actor',customer)).status).toBe(503);
  expect((await mounted.get('/stars').set('x-fixture-actor',customer)).body.map(r=>r.id)).toEqual([legacyStar.id]);
  strictCohort.STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;
  // Actual source OFF never selects the staged enrollment table.
  expect(await strictCohort.lockScope({query:()=>{throw Error('hard-off route queried cohort')}},strictConv,{user:{id:customer}})).toBeNull();
  }
  restoreScopedKeys();
  checkpoint('cleanup');

 }finally{
  if(primarySpy)primarySpy.mockRestore();
  if(replaySpy)replaySpy.mockRestore();
  primary.STAGE_PRIMARY_MESSAGES=false;
  canonicalPolicy.STAGE_CANONICAL_PRIMARY_TEXT=sourceCanonicalStage;
  strictCohort.STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;
  restoreScopedKeys();
  if(previousMask===undefined)delete process.env.FEATURE_CONTACT_MASKING;else process.env.FEATURE_CONTACT_MASKING=previousMask;
  if(writerPool)await writerPool.end();
  if(ownerPool)await ownerPool.end();
  if(started)command('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
},FIXTURE_TOTAL_TIMEOUT_MS);

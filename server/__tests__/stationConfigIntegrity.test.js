'use strict';
const { mockQuery, resetMocks }=require('./setup');
const cashback=require('../services/creditCashbackService');
const stations=require('../services/creditStationsService');
const {createHash}=require('node:crypto');
const rows=config=>({rows:Object.entries(config).map(([key,value])=>({key,value}))});
const seeded={
 enabled:true,station_aml_daily_cap_minor:500000,station_customer_daily_cap_minor:200000,
 station_pin_web_daily_cap_minor:50000,station_provisional_monthly_cap_htg_minor:1500000,
 station_tier_daily_caps_minor:{starter:200000,station:2000000,master:10000000},
 station_provisional_caps_minor:{HTG:1500000},
};
beforeEach(resetMocks);

test.each([
 ['session',()=>stations.createSession({kind:'cash_in',amountMinor:100,currencyCode:'HTG'})],
 ['confirm',()=>stations.confirmSession({})],
 ['earn',()=>cashback.earn({userId:'synthetic',currencyCode:'HTG',eligibleBaseMinor:100,commissionMinor:20,idempotencyKey:'synthetic'})],
])('%s cannot continue on a failed settings read or permanently record a zero reward',async(_,run)=>{
 mockQuery.mockRejectedValueOnce(new Error('synthetic internal error'));
 await expect(run()).rejects.toMatchObject({status:503,code:'bonus_config_unavailable'});
 expect(mockQuery).toHaveBeenCalledTimes(1);
 expect(mockQuery.mock.calls[0][0]).toMatch(/^SELECT key, value FROM credit_cashback_config/);
});

test.each([{}, {enabled:'true'}, {enabled:1}, {enabled:null}, {...seeded,station_customer_daily_caps_minor:{HTG:'100'}},
 {...seeded,station_tier_daily_caps_minor:['100']}, {...seeded,station_provisional_caps_minor:{HTG:-1}},
 {...seeded,station_aml_daily_cap_minor:null}])('unknown or corrupted configuration never grants authority: %j',async config=>{
 mockQuery.mockResolvedValueOnce(rows(config));
 await expect(cashback.assertEnabled()).rejects.toMatchObject({status:503,code:'bonus_config_unavailable'});
});

test('locked confirmation requires every seeded scalar/base control; empty optional override or explicit null does not change normal semantics',async()=>{
 for(const key of Object.keys(seeded).filter(x=>x!=='enabled')){
   const partial={...seeded};delete partial[key];
   const db={query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce(rows(partial))};
   await expect(cashback.assertEnabled(db,{lockForConfirmation:true})).rejects.toMatchObject({status:503,code:'bonus_config_unavailable'});
 }
 const db={query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]})
   .mockResolvedValueOnce(rows({...seeded,station_aml_daily_caps_minor:null,station_customer_daily_caps_minor:{}}))};
 await expect(cashback.assertEnabled(db,{lockForConfirmation:true})).resolves.toMatchObject({station_aml_daily_caps_minor:null,station_customer_daily_caps_minor:{}});
 expect(db.query.mock.calls.map(([sql])=>sql)).toEqual([
   'SET TRANSACTION ISOLATION LEVEL READ COMMITTED','LOCK TABLE credit_cashback_config IN SHARE MODE','SELECT key, value FROM credit_cashback_config',
 ]);
});

function fixture(changed,provisional,{lockError=false,readError=false}={}){
 const old={...seeded,station_aml_daily_caps_minor:{HTG:10000},station_customer_daily_caps_minor:{HTG:10000},
   station_pin_web_daily_caps_minor:{HTG:10000},station_provisional_caps_minor:{HTG:10000}};
 const station={id:'22222222-2222-4222-8222-222222222222',name:'Fixture',tier:'starter',
   owner_user_id:'33333333-3333-4333-8333-333333333333',status:'active',cash_in_available:true,cash_out_available:true};
 const session={id:'11111111-1111-4111-8111-111111111111',station_id:station.id,kind:'cash_in',
   amount_minor:200,currency_code:'HTG',token_hash:'a'.repeat(64),expires_at:new Date(Date.now()+120000),status:'open'};
 const pin='1234',agentCode='123456',pinHash=stations.hashPin(pin),customerUserId='44444444-4444-4444-8444-444444444444';
 let configReads=0;
 mockQuery.mockImplementation(async sql=>{
   if(sql.includes('LOCK TABLE credit_cashback_config')){
      if(lockError)throw Error('synthetic lock failure');return {rows:[]};
   }
   if(sql.includes('SELECT key, value FROM credit_cashback_config')){
      if(++configReads===1)return rows(old);
      if(readError)throw Error('synthetic locked read failure');
      return rows({...old,...changed});
   }
   if(sql.includes('FROM credit_station_sessions WHERE'))return {rows:[session]};
   if(sql.includes('FROM credit_stations WHERE id'))return {rows:[station]};
   if(sql.includes('UPDATE credit_station_sessions SET attempts'))return {rows:[{attempts:1,agent_code_hash:createHash('sha256').update(agentCode).digest('hex')}]};
   if(sql.includes('RETURNING pin_hash, failed_attempts'))return {rows:[{pin_hash:pinHash,failed_attempts:1}]};
   if(sql.includes('FROM credit_provisional_accounts WHERE user_id'))return {rows:provisional?[{...provisional,user_id:customerUserId}]:[]};
   if(sql.includes('SELECT COALESCE(SUM(amount_minor)'))return {rows:[{total:'0'}]};
   if(sql.includes('SELECT currency_code, COALESCE(SUM(amount_minor)'))return {rows:[{currency_code:'HTG',total:'0'}]};
   if(/INSERT INTO credit_station_inventory|INSERT INTO credit_station_transactions/.test(sql))throw Error('fixture must stop before any inventory or value movement');
   return {rows:[]};
 });
 return {token:'synthetic',agentCode,pin,customerUserId,consentToken:stations.signConsent(session,station,old).consentToken};
}

test.each([
 ['station AML', {station_aml_daily_caps_minor:{HTG:100}},null,'station_daily_limit'],
 ['customer AML',{station_customer_daily_caps_minor:{HTG:100}},null,'station_customer_daily_limit'],
 ['PIN web daily',{station_pin_web_daily_caps_minor:{HTG:100}},{verified_at:null},'station_customer_daily_limit'],
 ['provisional monthly',{station_provisional_caps_minor:{HTG:100}},{verified_at:null},'station_provisional_limit'],
])('actual confirmation applies the freshly locked %s cap before any inventory or value movement',async(_,changed,provisional,code)=>{
 await expect(stations.confirmSession(fixture(changed,provisional))).rejects.toMatchObject({status:409,code});
 const calls=mockQuery.mock.calls.map(([sql])=>sql);
 const lock=calls.indexOf('LOCK TABLE credit_cashback_config IN SHARE MODE');
 const fresh=calls.lastIndexOf('SELECT key, value FROM credit_cashback_config');
 const sessionLock=calls.findIndex(sql=>sql.includes('credit_station_sessions WHERE id=$1 FOR UPDATE'));
 const customerLock=calls.findIndex(sql=>sql.includes('pg_advisory_xact_lock'));
 expect(calls[lock-1]).toBe('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
 expect(lock).toBeGreaterThan(0);expect(fresh).toBeGreaterThan(lock);
 expect(sessionLock).toBeGreaterThan(fresh);expect(customerLock).toBeGreaterThan(sessionLock);
 expect(calls.some(sql=>/INSERT INTO credit_station_inventory|INSERT INTO credit_station_transactions/.test(sql))).toBe(false);
});

test.each([
 [{enabled:false},{},'bonus_disabled'],
 [{station_customer_daily_caps_minor:{HTG:'100'}},{},'bonus_config_unavailable'],
 [{},{lockError:true},'bonus_config_unavailable'],
 [{},{readError:true},'bonus_config_unavailable'],
])('second confirmation settings failure or pause refuses before taking money-row locks',async(changed,opts,code)=>{
 await expect(stations.confirmSession(fixture(changed,null,opts))).rejects.toMatchObject({status:503,code});
 const calls=mockQuery.mock.calls.map(([sql])=>sql);
 expect(calls).toContain('LOCK TABLE credit_cashback_config IN SHARE MODE');
 expect(calls.some(sql=>sql.includes('credit_station_sessions WHERE id=$1 FOR UPDATE'))).toBe(false);
 expect(calls.some(sql=>/INSERT INTO credit_station_inventory|INSERT INTO credit_station_transactions/.test(sql))).toBe(false);
});

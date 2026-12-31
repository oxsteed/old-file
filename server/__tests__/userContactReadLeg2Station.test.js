'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const {blindIndex}=require('../utils/blindIndex');
jest.mock('../services/creditCashbackService',()=>({...jest.requireActual('../services/creditCashbackService'),assertEnabled:jest.fn(async()=>({enabled:true}))}));
const express=require('express'),request=require('supertest'),crypto=require('crypto');
const stations=require('../services/creditStationsService');
const {errorHandler}=require('../middleware/errorHandler');
function app(){const a=express();a.use(express.json());a.use('/api',require('../routes/creditCashbackStations'));a.use(errorHandler);return a;}
const phone='+12025550123';
const station={id:'22222222-2222-4222-8222-222222222222',status:'active',name:'Fixture',cash_in_available:true,cash_out_available:true};
const session={id:'11111111-1111-4111-8111-111111111111',station_id:station.id,kind:'cash_in',amount_minor:2000,currency_code:'HTG',token_hash:'a'.repeat(64),expires_at:new Date(Date.now()+120000),status:'open'};
const code='123456';
const input=()=>({phone,pin:'1234',token:'fixture',agentCode:code,consentToken:stations.signConsent(session,station,{}).consentToken});
beforeEach(resetMocks);
function fixture(mode){
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM credit_station_sessions WHERE token_hash'))return{rows:[session]};
  if(sql.includes('FROM credit_stations WHERE id'))return{rows:[station]};
  if(sql.includes('UPDATE credit_station_sessions SET attempts'))return{rows:[{attempts:1,agent_code_hash:crypto.createHash('sha256').update(code).digest('hex')}]};
  if(sql.includes('FROM credit_provisional_accounts WHERE phone'))return{rows:[]};
  if(sql.includes('SELECT id FROM users WHERE')){if(mode==='error')throw new Error('fixture lookup unavailable');return{rows:mode==='occupied'?[{id:'fixture-owner'}]:[]};}
  if(sql.includes('INSERT INTO users'))throw new Error('fixture stops before provisional write');
  return{rows:[]};
 });
}
test.each(['error','occupied','free'])('provisional confirmation %s lookup does not bypass identity guard (strict)',async mode=>{
 fixture(mode);const response=await request(app()).post('/api/stations/sessions/confirm').send(input());
 expect(response.status).toBe(mode==='occupied'?409:500);
 const calls=mockQuery.mock.calls;expect(calls.some(([s])=>s.includes('INSERT INTO users'))).toBe(mode==='free');
 expect(calls.some(([s])=>/INSERT INTO (credit_provisional_accounts|credit_user_pins|credit_station_transactions|oxsteed_credit_transactions)/.test(s))).toBe(false);
 const [sql,params]=calls.find(([s])=>s.includes('SELECT id FROM users WHERE'));expect(sql).not.toMatch(/\bphone\b/);expect(sql).toContain('phone_blind_index = $1');expect(params).toEqual([blindIndex('contact-phone','phone',phone)]);
});

test('strict invalid phone never reaches identity lookup or user/ledger write',async()=>{
 fixture('free');const response=await request(app()).post('/api/stations/sessions/confirm').send({...input(),phone:'not a phone'});
 expect(response.status).toBe(400);expect(response.body.code).toBe('station_phone_invalid');
 expect(mockQuery.mock.calls.some(([s])=>s.includes('SELECT id FROM users WHERE')||/INSERT INTO (users|credit_provisional_accounts|credit_station_transactions|oxsteed_credit_transactions)/.test(s))).toBe(false);
});

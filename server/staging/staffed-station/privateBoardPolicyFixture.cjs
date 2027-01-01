'use strict';
// Synthetic source-only adapter: execute the exact canonical validation
// functions without loading application bootstrap, providers, or wallets.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {cashRequired,parcelRequired}=require('./privateAvailability');
const AppError=require('../../utils/appError');
const read=name=>fs.readFileSync(path.join(__dirname,'../../services',name),'utf8');
const section=(source,start,end)=>{
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert(a>=0&&b>a);return source.slice(a,b);
};
const logistics=read('oxsteedLogisticsService.js'),cashback=read('creditCashbackService.js');
const parcel=vm.runInNewContext(
  section(logistics,'const DEFAULTS =','const SERVICE_TYPES =')+
  section(logistics,'const CORE_PROHIBITED =','const PROHIBITED_TOKENS =')+
  section(logistics,'function fail(','function isUuid(')+
  section(logistics,'function normalizeCategory(','function isProhibitedCategory(')+
  section(logistics,'function sanitizeConfig(','async function setConfig(')+
  '\n({DEFAULTS,CONFIG_BOUNDS,getConfig});',{AppError});
const cash=vm.runInNewContext(
  section(cashback,'const DEFAULTS =','function fail(')+
  section(cashback,'function fail(','function currency(')+
  section(cashback,'const STATION_CONFIRM_REQUIRED =','// Journal idempotency keys')+
  '\n({DEFAULTS,STATION_CONFIRM_REQUIRED,getConfig});',{AppError});
assert.deepEqual([...cash.STATION_CONFIRM_REQUIRED],cashRequired);
assert.deepEqual([...Object.keys(parcel.CONFIG_BOUNDS),'prohibited_categories'],parcelRequired);
const readers=Object.freeze({parcel:db=>parcel.getConfig(db,{bookingService:'station_station'}),cash:db=>cash.getConfig(db)});
const ddl=(name,table)=>{
  const src=fs.readFileSync(path.join(__dirname,'../../migrations',name),'utf8');
  return section(src,'CREATE TABLE IF NOT EXISTS '+table+' (','INSERT INTO '+table);
};
async function provision(db){
  await db.query(ddl('20261217110000_oxsteed_logistics_parcels.sql','logistics_parcel_config'));
  await db.query(ddl('20261215230000_credit_cashback_stations.sql','credit_cashback_config'));
}
async function seed(db){
  await db.query('TRUNCATE public.logistics_parcel_config,public.credit_cashback_config');
  const cashCaps={station_aml_daily_cap_minor:10000,station_customer_daily_cap_minor:10000,
    station_pin_web_daily_cap_minor:10000,station_provisional_monthly_cap_htg_minor:10000,
    station_tier_daily_caps_minor:{starter:10000,station:20000,master:30000},station_provisional_caps_minor:{HTG:10000}};
  for(const [key,value] of Object.entries({...parcel.DEFAULTS,enabled:true,station_parcels_enabled:true}))
    await db.query('INSERT INTO public.logistics_parcel_config(key,value) VALUES($1,$2::jsonb)',[key,JSON.stringify(value)]);
  for(const [key,value] of Object.entries({...cash.DEFAULTS,...cashCaps,enabled:true}))
    await db.query('INSERT INTO public.credit_cashback_config(key,value) VALUES($1,$2::jsonb)',[key,JSON.stringify(value)]);
}
module.exports={readers,provision,seed};

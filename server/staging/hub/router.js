'use strict';

const {Router}=require('express');
const {Pool}=require('pg');
const {describeDatabaseTarget,buildDatabaseConnectionConfig}=require('../../utils/databaseConfig');
const {rejectImpersonated}=require('../../middleware/rejectImpersonated');
const workflow=require('./workflow');

function connection(env) {
  if(!['development','test'].includes(env.NODE_ENV) || env.OXSTEED_HUB_TRIAL!=='true') return null;
  const url=env.HUB_TRIAL_DATABASE_URL;
  const db=describeDatabaseTarget(url),app=describeDatabaseTarget(env.DATABASE_URL);
  if (!['localhost','127.0.0.1','[::1]'].includes(db.host) || db.host!==app.host || db.port!==app.port ||
    db.database!==app.database || !/^oxsteed_hub_test_[a-z0-9_]+$/.test(db.database) ||
    db.user!=='oxsteed_hub_trial' || app.user===db.user ||
    [...new URL(url).searchParams.keys()].some(key=>key!=='sslmode')) return null;
  return db;
}

function restrictedPool(env) {
  const target=connection(env);
  if(!target) throw Error('Hub trial requires a separate local integration database and restricted login');
  const source=new Pool({...buildDatabaseConnectionConfig(env.HUB_TRIAL_DATABASE_URL,env.NODE_ENV,env),
    options:'-c search_path=pg_catalog,public,pg_temp',max:3,allowExitOnIdle:true,
    connectionTimeoutMillis:4000,statement_timeout:20000,lock_timeout:5000,idle_in_transaction_session_timeout:20000});
  source.on('error',()=>require('../../utils/logger').warn('Hub trial connection interrupted'));
  async function connect() {
    const client=await source.connect();
    try {
      const check=await client.query(`SELECT 1 FROM pg_roles r WHERE r.rolname=current_user
        AND current_user=session_user AND current_user=$1 AND current_database()=$2
        AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
        AND NOT has_schema_privilege(current_user,'public','CREATE')
        AND NOT has_table_privilege(current_user,'hub_transfers','DELETE,UPDATE,TRUNCATE')
        AND NOT has_any_column_privilege(current_user,'users','UPDATE,INSERT')
        AND NOT has_any_column_privilege(current_user,'hub_accounts','INSERT')`,[target.user,target.database]);
      if(check.rowCount!==1) throw Error('Unverified role');
      return client;
    } catch {
      client.release(true);
      throw Object.assign(Error('Hub trial unavailable'),{status:503});
    }
  }
  return {connect,async query(sql,args) {
    const client=await connect();
    try{return await client.query(sql,args);} finally {client.release();}
  }};
}

function defaults() {
  const {requireLogisticsCapability,requireCountryOnFile}=require('../../middleware/requireLogisticsAccess');
  return {auth:require('../../middleware/auth').requireAuth,country:requireCountryOnFile(),
    view:requireLogisticsCapability('warehouse.view'),operate:requireLogisticsCapability('warehouse.manage'),
    checkout:[require('../../middleware/requireEmailVerified'),require('../../middleware/requireTermsAcceptance'),
      require('../../middleware/checkRestrictions')('checkout'),require('../../middleware/rateLimiter').paymentsLimiter]};
}

function router(pool,guards=defaults()) {
  const r=Router();
  r.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next();},
    guards.auth,rejectImpersonated,guards.country,guards.view);
  const actor=req=>({userId:req.user.id,country:req.buyerCountry,canOperate:req.logisticsCapabilities?.warehouse?.manage===true});
  function handle(fn) {
    return async(req,res)=>{
      try {
        const data=await fn(req);
        if(data?.state==='invalid_ticket')return res.status(409).json({code:'hub_pickup'});
        return res.json({data});
      } catch(error) {
        const conflict=['23503','23505','23514','23P01','P0002','40001','40P01','55P03'].includes(error.code);
        const status=[400,403,404,409,503].includes(error.status)?error.status:
          conflict?409:['22P02','22007','22008','22003'].includes(error.code)?400:503;
        const code=/^hub_[a-z_]+$/.test(error.code)?error.code:status===503?'hub_unavailable':'hub_refused';
        return res.status(status).json({code});
      }
    };
  }
  r.get('/',handle(req=>workflow.sites(pool,actor(req))));
  // Active warehouse assignments and the application's capability are both
  // necessary to expose operational details, including task and bin IDs.
  r.get('/:site',handle(async req=>{
    const data=await workflow.workspace(pool,actor(req),req.params.site);
    return data;
  }));
  const checkout=Router();
  checkout.use(...guards.checkout);
  r.post('/:site/commands',(req,res,next)=>{
    let role;
    try {role=workflow.roleFor(req.body?.kind);} catch {return res.status(400).json({code:'hub_command'});}
    if(role==='operator') return guards.operate(req,res,next);
    if(['pay','order','rent'].includes(req.body.kind)) return checkout(req,res,next);
    return next();
  },handle(req=>workflow.execute(pool,actor(req),req.params.site,req.body)));
  return r;
}
function mount(logistics,env) {
  if(!['test','development'].includes(env.NODE_ENV)||env.OXSTEED_HUB_TRIAL!=='true')return;
  const pool=restrictedPool(env);
  logistics.use('/hub',router(pool));
  logistics.use('/dock-scheduling',require('../dock-yard/router')(pool,{includeGate:true}));
}
module.exports={connection,router,mount};

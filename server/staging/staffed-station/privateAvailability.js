'use strict';

// Staged private board only. A positive observation is an inquiry candidate,
// never a public listing or authority to accept a parcel, trade cash or
// perform a regulated service. Existing live service checks remain required.
const cashRequired=Object.freeze([
  'station_aml_daily_cap_minor','station_customer_daily_cap_minor',
  'station_pin_web_daily_cap_minor','station_provisional_monthly_cap_htg_minor',
  'station_tier_daily_caps_minor','station_provisional_caps_minor',
]);
const parcelRequired=Object.freeze([
  'base_minor_usd','per_km_minor_usd','per_kg_minor_usd','urgent_multiplier_bps',
  'handling_fee_minor_usd','insurance_rate_bps','insurance_pool_cap_minor_usd',
  'driver_share_bps','storage_free_days','storage_fee_per_day_minor_usd',
  'storage_hold_days','cold_chain_max_hours','no_bond_declared_cap_minor_usd','prohibited_categories',
]);
async function lane(db,kind,readers) {
  const spec=kind==='pickup'
    ? {sql:'SELECT key,value FROM public.logistics_parcel_config ORDER BY key FOR SHARE',switches:['enabled','station_parcels_enabled'],required:parcelRequired,read:readers?.parcel}
    : {sql:'SELECT key,value FROM public.credit_cashback_config ORDER BY key FOR SHARE',switches:['enabled'],required:cashRequired,read:readers?.cash};
  if(typeof spec.read!=='function')return 'unknown';
  // Failed/absent config source must not poison the other independent lane
  // or make a default-on decision. All present policy rows stay locked until
  // the board transaction ends; a missing required row never becomes eligible
  // by a concurrent insertion after the locked snapshot.
  await db.query('SAVEPOINT station_private_lane');
  let outcome='unknown';
  try {
    const {rows}=await db.query(spec.sql);
    const raw=new Map();
    for(const row of rows){
      if(typeof row.key!=='string'||raw.has(row.key)||!Object.hasOwn(row,'value'))throw Error('invalid config');
      raw.set(row.key,row.value);
    }
    if(spec.switches.some(k=>raw.get(k)===false))outcome='paused';
    else if(spec.switches.every(k=>raw.get(k)===true)&&spec.required.every(k=>raw.has(k))){
      // The trusted fixture-supplied reader is the exact canonical source
      // validator, not a caller-selected setting or bool. It runs on the
      // same locked connection. A complete product decision remains external.
      const config=await spec.read(db);
      if(config&&spec.switches.every(k=>config[k]===true))outcome='candidate';
    }
  }catch{await db.query('ROLLBACK TO SAVEPOINT station_private_lane');}
  finally{await db.query('RELEASE SAVEPOINT station_private_lane');}
  return outcome;
}
async function privateAvailability(db,board,revisionId,readers){
  // Local evidence alone cannot make a candidate when the corresponding
  // canonical configuration is absent/malformed/paused. Food remains
  // independent because no new food launch/auth authority is inferred here.
  const pickup=board.status.pickup==='candidate'?await lane(db,'pickup',readers):'unknown';
  const cash=board.status.cash_out==='candidate'?await lane(db,'cash_out',readers):'unknown';
  function narrow(service,policy){
    const value=board.status[service];
    if(value!=='candidate')return value;
    return policy==='candidate'?'candidate':policy;
  }
  return Object.freeze({revisionId,expires:board.expires,get status(){
    // No other site identifiers, duties, owner records, schedules, capacity
    // quantities or source configuration leave this private scoped board.
    return Object.freeze({food:board.status.food,pickup:narrow('pickup',pickup),cash_out:narrow('cash_out',cash)});
  }});
}
module.exports={privateAvailability,cashRequired,parcelRequired};

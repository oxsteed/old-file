'use strict';

// Internal fixture projections, never a public Station feed. The only inputs
// to suggest() are short-lived results issued here for already scoped sites.
const issued=new WeakMap();
const services=['food','pickup','cash_out'];
async function availability(db,actor,staff,last,resolve) {
  if (process.env.NODE_ENV!=='test') throw Error('Disposable harness only');
  const {rows}=await db.query(`
    SELECT o.*,s.cash_out_available,
      floor(extract(epoch FROM o.valid_until)*1000)::bigint AS deadline
    FROM fixture_service_observations o
    JOIN staffed_station.links l ON l.id=o.link_id
    JOIN credit_stations s ON s.id=l.station_id
    WHERE o.link_id=$1 AND o.desk_id=$2
      AND o.observed_at<=clock_timestamp() AND o.valid_until>clock_timestamp()
      AND o.valid_until<=o.observed_at+interval '1 minute'
    FOR SHARE OF o,s`,[actor.linkId,last.request_id]);
  const status={};
  const expires=Math.min(Date.now()+5000,Number(staff.deadline));
  const limits={};
  for (const service of services) {
    const row=rows.find(r=>r.service===service);
    status[service]='unknown';
    if (!row) continue;
    limits[service]=Math.min(expires,Number(row.deadline));
    if (row.paused===true) {status[service]='paused';continue;}
    if (row.holiday_closed===true || row.scheduled===false) {status[service]='closed';continue;}
    if (row.paused!==false || row.scheduled!==true || row.holiday_closed!==false ||
        row.staffed!==true || row.device_ready!==true || row.accepting!==true) continue;
    if (service==='pickup' && row.space_confirmed!==true) {
      if (row.space_confirmed===false) status[service]='full';
      continue;
    }
    // The Haiti fixture cannot infer physical liquidity from a wallet balance.
    if (service==='cash_out' && (staff.country_code!=='HT' || row.currency!=='HTG' ||
        row.cash_out_available!==true || row.cash_confirmed!==true)) continue;
    if (!row.duty_id) continue;
    try {
      const worker=await resolve(db,actor,row.duty_id);
      if (worker.lead_punch_id!==staff.punch_id || !worker.renewable) continue;
      limits[service]=Math.min(limits[service],Number(worker.deadline));
      status[service]='candidate';
    } catch(error) {
      if (error.code!=='scope') throw error;
    }
  }
  // Never extend a candidate beyond the earliest duty, device, membership,
  // training or observation expiry. Each service can expire independently.
  const result=Object.freeze({stationId:staff.station_id,country:staff.country_code,
    get status() {
      const now=Date.now();
      return Object.freeze(Object.fromEntries(services.map(key=>
        [key,limits[key]>now?status[key]:'unknown'])));
    },expires});
  issued.set(result,limits);
  return result;
}

// No distance ranking or rerouting. The returned Station ID is just a
// candidate for a new inquiry. It can never redirect an existing shipment.
function suggest(origin,others,service) {
  const now=Date.now();
  if (!issued.has(origin) || origin.expires<=now || !services.includes(service)
      || origin.status[service]==='candidate') return null;
  const candidates=new Map();
  for (const site of others) {
    if (!issued.has(site) || site.expires<=now || site.country!==origin.country ||
        site.stationId===origin.stationId) continue;
    // If the caller has conflicting snapshots, a single pause wins.
    const eligible=issued.get(site)[service]>now && site.status[service]==='candidate';
    candidates.set(site.stationId,eligible && candidates.get(site.stationId)!==false);
  }
  for (const [id,eligible] of candidates) if (eligible) return id;
  return null;
}

module.exports={availability,suggest};

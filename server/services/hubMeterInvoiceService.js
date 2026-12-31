'use strict';
const {createHash}=require('node:crypto');
const {AppError}=require('../middleware/errorHandler');
const {assertHubOperationsEnabled,hubOperationsEnabled}=require('./hubOperationsGate');
const {spendWithCreditInTransaction}=require('./creditSpendAdapter');
const credit=require('./oxsteedCreditService');
const {resolveAccess}=require('./access/featureRegistry');
const meters=['receive_lpn','putaway_lpn','pick_unit','pack_order','ship_order','on_hand_lpn_day'];
const uuidPat=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function check(v,code='conflict',status=409){if(!v)throw new AppError('Hub metered invoice request refused',status,'hub_meter_'+code);}
function uuid(v){check(typeof v==='string'&&uuidPat.test(v),'input',400);return v.toLowerCase();}
function shape(v,keys){check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'input',400);}
function money(v){check(typeof v==='string'&&/^(0|[1-9][0-9]{0,11})$/.test(v),'amount',400);return BigInt(v);}
function hash(v){return createHash('sha256').update(JSON.stringify(v)).digest('hex');}
function sameDigest(a,b){check(typeof b==='string'&&/^[0-9a-f]{64}$/.test(b)&&a===b,'terms',400);}
function date(v){check(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v),'period',400);const d=new Date(v+'T00:00:00Z');check(Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v,'period',400);return v;}
async function one(db,sql,args,code='scope',status=404){const {rows}=await db.query(sql,args);check(rows.length===1,code,status);return rows[0];}
async function scope(db,site,actor,mode){
 check(['merchant','operator'].includes(mode),'scope',403);site=uuid(site);actor=uuid(actor);
 check((await one(db,'SELECT hub_ops_lock_site($1,$2,$3) AS ok',[site,actor,mode])).ok,'scope',403);
 const s=await one(db,`SELECT c.id,c.tenant_id,cl.business_id,b.user_id AS merchant_user_id,t.operator_business_id,op.user_id AS operator_user_id
  FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.active
  JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
  JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
  JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
  JOIN hub_ops_sites h ON h.custody_id=c.id AND h.enabled
  WHERE c.id=$1 AND c.active AND cl.owner_kind='merchant' FOR SHARE OF c,cl,b,t,op,h`,[site]);
 if(mode==='merchant')check(s.merchant_user_id===actor&&(await one(db,'SELECT can_read_charges FROM wms_portal_scopes WHERE id=$1 AND owner_id=$2',[site,actor])).can_read_charges,'scope',403);
 return s;
}
async function independentAdmin(db,site,actor){
 actor=uuid(actor);site=uuid(site);
 const s=await one(db,`SELECT b.user_id AS merchant_user_id,op.user_id AS operator_user_id,t.operator_business_id, h.enabled
  FROM hub_ops_sites h JOIN wms_custodies c ON c.id=h.custody_id
  JOIN wms_clients cl ON cl.id=c.client_id JOIN businesses b ON b.id=cl.business_id
  JOIN wms_tenants t ON t.id=c.tenant_id JOIN businesses op ON op.id=t.operator_business_id
  JOIN users u ON u.id=$2 AND u.role='super_admin' AND u.is_active AND u.deleted_at IS NULL
    AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false)
  WHERE h.custody_id=$1 AND cl.owner_kind='merchant' FOR UPDATE OF c FOR SHARE OF h,cl,b,t,op,u`,[site,actor]);
 check(![s.merchant_user_id,s.operator_user_id].includes(actor),'scope',403);return s;
}
async function card(db,site,cardId){
 const r=await one(db,`SELECT r.id,r.custody_id,r.created_by,r.approved_by,r.version,r.country,r.currency,r.decimals,
  r.valid_from::text,r.valid_until::text,r.receive_lpn::text,r.putaway_lpn::text,r.pick_unit::text,
  r.pack_order::text,r.ship_order::text,r.on_hand_lpn_day::text
  FROM wms_approved_rates r WHERE r.id=$1 AND r.custody_id=$2`,[uuid(cardId),uuid(site)],'rate',404);
 const {rows:capacity}=await db.query(`SELECT c.resource_id,x.kind,c.unit_minor::text,c.period_seconds FROM wms_capacity_rate_terms c
   JOIN wms_capacity_resources x ON x.id=c.resource_id WHERE c.draft_id=$1 AND c.custody_id=$2 ORDER BY c.resource_id`,[r.id,site]);
 const rates=Object.fromEntries(meters.map(m=>[m,r[m]]));
 const terms={cardId:r.id,custodyId:r.custody_id,currency:r.currency,validFrom:r.valid_from,validUntil:r.valid_until,
  taxTreatment:'approved_rate_includes_applicable_tax',rates,capacityRates:capacity.map(x=>({resourceId:x.resource_id,kind:x.kind,unitMinor:x.unit_minor,periodSeconds:x.period_seconds})),rateVersion:r.version};
 const eligible=r.country==='HT'&&r.currency==='HTG'&&r.decimals===2&&meters.some(m=>BigInt(r[m])>0n)&&
  (BigInt(r.on_hand_lpn_day)===0n||capacity.every(x=>x.kind!=='pallet'||BigInt(x.unit_minor)===0n));
 return {terms,digest:hash(terms),eligible,createdBy:r.created_by,approvedBy:r.approved_by};
}
function policyView(p,c){return {...c.terms,digest:c.digest,state:p?.accepted_at?'accepted':p?'offered':'available',acceptedAt:p?.accepted_at||null,storageStartsAt:p?.accepted_at?new Date(Date.parse(p.accepted_at)+86400000).toISOString().slice(0,10):null};}
async function offerPolicy(db,{custodyId,actorUserId,body}){
 assertHubOperationsEnabled();shape(body,['cardId','confirmed','taxTreatment']);check(body.confirmed===true&&body.taxTreatment==='approved_rate_includes_applicable_tax','confirmation',400);
 const s=await independentAdmin(db,custodyId,actorUserId);check(s.enabled,'scope',403);
 // Lock custody to serialize operator/merchant policy work.
 await one(db,'SELECT id FROM wms_custodies WHERE id=$1 FOR UPDATE',[uuid(custodyId)]);
 const c=await card(db,custodyId,body.cardId);
 check(c.eligible&&c.createdBy!==actorUserId&&c.createdBy!==c.approvedBy&&c.terms.validUntil>new Date().toISOString().slice(0,10),'policy',400);
 const {rows:[p]}=await db.query('SELECT * FROM hub_meter_policies WHERE card_id=$1 FOR UPDATE',[body.cardId]);
 if(p){check(Buffer.from(p.digest).toString('hex')===c.digest,'terms');return {...policyView(p,c),replayed:true};}
 const created=await one(db,"INSERT INTO hub_meter_policies(card_id,custody_id,offered_by,digest,tax_treatment) VALUES($1,$2,$3,$4,'approved_rate_includes_applicable_tax') RETURNING *",[c.terms.cardId,custodyId,actorUserId,Buffer.from(c.digest,'hex')]);
 return policyView(created,c);
}
async function acceptPolicy(db,{custodyId,actorUserId,cardId,body}){
 assertHubOperationsEnabled();shape(body,['digest','confirmed']);check(body.confirmed===true,'confirmation',400);
 const s=await scope(db,custodyId,actorUserId,'merchant');const c=await card(db,s.id,cardId);sameDigest(c.digest,body.digest);
 check(c.eligible&&c.terms.validUntil>new Date().toISOString().slice(0,10),'policy');
 const p=await one(db,'SELECT * FROM hub_meter_policies WHERE card_id=$1 AND custody_id=$2 FOR UPDATE',[cardId,s.id]);
 sameDigest(Buffer.from(p.digest).toString('hex'),body.digest);if(p.accepted_at){check(p.accepted_by===actorUserId,'scope',403);return {...policyView(p,c),replayed:true};}
 check(p.offered_by!==actorUserId,'scope',403);
 return policyView(await one(db,'UPDATE hub_meter_policies SET accepted_by=$2,accepted_at=clock_timestamp() WHERE card_id=$1 RETURNING *',[cardId,actorUserId]),c);
}
async function policies(db,site,includeAvailable=false){
 const {rows}=await db.query(`SELECT r.id,p.accepted_at,p.offered_by,p.digest FROM wms_approved_rates r LEFT JOIN hub_meter_policies p ON p.card_id=r.id
  WHERE r.custody_id=$1 AND r.currency='HTG' AND r.decimals=2 AND r.valid_until>=current_date
  AND (r.receive_lpn>0 OR r.putaway_lpn>0 OR r.pick_unit>0 OR r.pack_order>0 OR r.ship_order>0 OR r.on_hand_lpn_day>0)
  AND ($2 OR p.card_id IS NOT NULL) ORDER BY r.valid_from,r.id LIMIT 100`,[site,includeAvailable]);
 const out=[];for(const r of rows){const c=await card(db,site,r.id);if(c.eligible)out.push(policyView(r.offered_by?r:null,c));}return out;
}
async function adminCandidates(db,{actorUserId}){
 assertHubOperationsEnabled();await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)",[uuid(actorUserId)]);
 const {rows}=await db.query(`SELECT h.custody_id,b.business_name,w.name AS warehouse_name FROM hub_ops_sites h
 JOIN wms_custodies c ON c.id=h.custody_id AND c.active JOIN wms_clients cl ON cl.id=c.client_id AND cl.active
 JOIN businesses b ON b.id=cl.business_id AND b.is_active JOIN warehouses w ON w.id=c.warehouse_id AND w.country='HT'
 WHERE h.enabled ORDER BY h.custody_id LIMIT 100`);
 const out=[];for(const site of rows){const p=await policies(db,site.custody_id,true);if(p.length)out.push({...site,policies:p});}return {sites:out};
}
const lineSql=`SELECT u.id AS charge_id,u.meter,u.quantity::text,u.unit_minor::text,u.amount_minor::text,u.service_day::text,
  r.version AS rate_version,h.reference FROM wms_unbilled u
  JOIN wms_approved_rates r ON r.id=u.card_id AND r.custody_id=u.custody_id
  JOIN wms_charge_history h ON h.id=u.id`;
function lineView(x){return {id:x.charge_id,meter:x.meter,quantity:x.quantity,unitMinor:x.unit_minor,amountMinor:x.amount_minor,serviceDay:x.service_day,rateVersion:x.rate_version,reference:x.reference||null};}
function invoiceHash(i,lines){return hash({id:i.id,custodyId:i.custody_id,merchantUserId:i.merchant_user_id,operatorBusinessId:String(i.operator_business_id),
 periodStart:i.period_start,periodEnd:i.period_end,currency:'HTG',totalMinor:String(i.total_minor),lines:lines.map(lineView)});}
async function getInvoice(db,id,site,lock=false){return one(db,`SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i WHERE id=$1 AND custody_id=$2 ${lock?'FOR UPDATE':''}`,[uuid(id),uuid(site)]);}
async function lines(db,id){return (await db.query(lineSql+' JOIN hub_meter_invoice_lines l ON l.charge_id=u.id WHERE l.invoice_id=$1 ORDER BY l.line_no',[id])).rows;}
async function evidence(db,i,lock=false){
 if(!i.purchase_id)return {verified:i.state!=='paid'&&i.state!=='refunded',paidMinor:'0',refundedMinor:'0',lastRefund:null};
 const {rows:[p]}=await db.query(`SELECT t.* FROM oxsteed_credit_transactions t JOIN oxsteed_credit_accounts a ON a.id=t.debit_account_id
 JOIN credit_participants cp ON cp.partner_id=t.partner_id AND cp.participant_type='rental_seller' AND cp.business_id=$2
 WHERE t.id=$1 AND t.transaction_type='purchase' AND t.status='posted' AND t.currency_code='HTG'
  AND t.reference_type='hub_meter_invoice' AND t.reference_id=$3 AND t.amount_cents=$4 AND a.customer_id=$5 ${lock?'FOR UPDATE OF t':''}`,
 [i.purchase_id,i.operator_business_id,i.id,i.total_minor,i.merchant_user_id]);
 if(!p)return {verified:false,paidMinor:null,refundedMinor:null,lastRefund:null};
 const {rows}=await db.query(`SELECT id,amount_cents FROM oxsteed_credit_transactions WHERE transaction_type='refund' AND status='posted'
  AND reference_type='oxsteed_credit_purchase' AND reference_id=$1 AND currency_code='HTG' AND debit_account_id=$2 AND credit_account_id=$3 AND partner_id IS NOT DISTINCT FROM $4
  ORDER BY created_at,id`,[p.id,p.credit_account_id,p.debit_account_id,p.partner_id]);
 const refunded=rows.reduce((n,r)=>n+BigInt(r.amount_cents),0n);
 return {verified:refunded<=BigInt(i.total_minor),paidMinor:String(p.amount_cents),refundedMinor:String(refunded),lastRefund:rows.at(-1)?.id||null,purchase:p};
}
async function invoiceView(db,i){
 const l=await lines(db,i.id),e=await evidence(db,i);
 const {rows:[dispute]}=await db.query('SELECT reason_code,state,opened_at,reviewed_at FROM hub_meter_invoice_disputes WHERE invoice_id=$1',[i.id]);
 const verified=e.verified&&invoiceHash(i,l)===Buffer.from(i.digest).toString('hex');
 let state=i.state;
 if(!verified)state='reconciliation_required';
 else if(i.purchase_id&&BigInt(e.refundedMinor)>0n)state=BigInt(e.refundedMinor)===BigInt(i.total_minor)?'refunded':'partially_refunded';
 return {id:i.id,custodyId:i.custody_id,periodStart:i.period_start,periodEnd:i.period_end,version:1,state,
  digest:Buffer.from(i.digest).toString('hex'),totalMinor:String(i.total_minor),currency:'HTG',issuedAt:i.sealed_at,cutoffAt:i.cutoff_at,
  lines:l.map(lineView),paidMinor:verified?e.paidMinor:null,refundedMinor:verified?e.refundedMinor:null,
  dispute:dispute||null,reconciliationRequired:!verified};
}
async function workspace(db,{custodyId,actorUserId,mode}){
 if(mode==='merchant'){
   const site=uuid(custodyId),actor=uuid(actorUserId);
   await one(db,'SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL',[actor]);
   // Existing obligations remain visible even when the feature/custody is
   // paused or merchant ownership changes. No new policy or another payer
   // is exposed without the current live merchant scope.
   let current=false;
   if(hubOperationsEnabled()){
     const {rows:[r]}=await db.query("SELECT hub_ops_lock_site($1,$2,'merchant') AS ok",[site,actor]);
     if(r?.ok){const p=(await db.query('SELECT can_read_charges FROM wms_portal_scopes WHERE id=$1 AND owner_id=$2',[site,actor])).rows[0];if(p?.can_read_charges){const s=await scope(db,site,actor,'merchant');current=s.merchant_user_id===actor;}}
   }
   const {rows}=await db.query("SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i WHERE custody_id=$1 AND merchant_user_id=$2 AND state<>'draft' ORDER BY cutoff_at DESC,id LIMIT 100",[site,actor]);
   if(!current&&!rows.length)check(false,'scope',404);
   const invoices=[];for(const i of rows)invoices.push(await invoiceView(db,i));
   return {policies:current?await policies(db,site):[],invoices,canCreateNew:current};
 }
 assertHubOperationsEnabled();const s=await scope(db,custodyId,actorUserId,mode);
 const {rows}=await db.query("SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i WHERE custody_id=$1 AND state<>'draft' ORDER BY cutoff_at DESC,id LIMIT 100",[s.id]);
 const invoices=[];for(const i of rows)invoices.push(await invoiceView(db,i));
 return {policies:await policies(db,s.id),invoices,canCreateNew:true};
}
async function myInvoices(db,{actorUserId}){
 const actor=uuid(actorUserId);
 await one(db,'SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL',[actor]);
 const {rows}=await db.query("SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i WHERE merchant_user_id=$1 AND state<>'draft' ORDER BY cutoff_at DESC,id LIMIT 100",[actor]);
 const invoices=[];for(const i of rows)invoices.push(await invoiceView(db,i));
 return {invoices,policies:[],canCreateNew:false};
}
async function adminDisputes(db,{actorUserId}){
 await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)",[uuid(actorUserId)]);
 const {rows}=await db.query("SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i JOIN hub_meter_invoice_disputes d ON d.invoice_id=i.id JOIN wms_custodies c ON c.id=i.custody_id JOIN wms_clients cl ON cl.id=c.client_id JOIN businesses b ON b.id=cl.business_id JOIN wms_tenants t ON t.id=c.tenant_id JOIN businesses op ON op.id=t.operator_business_id WHERE d.state='open' AND i.issued_by<>$1 AND i.merchant_user_id<>$1 AND b.user_id<>$1 AND op.user_id<>$1 ORDER BY d.opened_at,i.id LIMIT 100",[actorUserId]);
 const invoices=[];for(const i of rows){await independentAdmin(db,i.custody_id,actorUserId);invoices.push(await invoiceView(db,i));}return {invoices};
}
// Coverage is a separate check from priced charges. Once a merchant
// accepts a metered contract, new physical events and closed stock-days
// cannot disappear from a statement merely because the reviewed card
// expired. Explicit zero rates on a valid card remain zero, not a gap.
async function coverageGaps(db,{custodyId,actorUserId,start=null,end=null}){
 const {rows:[first]}=await db.query('SELECT min(accepted_at) AS at FROM hub_meter_policies WHERE custody_id=$1 AND accepted_by=$2',[custodyId,actorUserId]);
 if(!first?.at)return {events:0,days:0};
 const result=await one(db,`SELECT (SELECT count(*) FROM wms_charge_sources e
   LEFT JOIN wms_approved_rates r ON r.custody_id=e.custody_id
    AND r.valid_from<=(e.occurred_at AT TIME ZONE 'UTC')::date AND r.valid_until>(e.occurred_at AT TIME ZONE 'UTC')::date
   LEFT JOIN hub_meter_policies p ON p.card_id=r.id AND p.custody_id=e.custody_id AND p.accepted_by=$2 AND p.accepted_at<=e.occurred_at
   WHERE e.custody_id=$1 AND e.occurred_at>=$3::timestamptz
    AND ($4::date IS NULL OR (e.occurred_at AT TIME ZONE 'UTC')::date >= $4)
    AND ($5::date IS NULL OR (e.occurred_at AT TIME ZONE 'UTC')::date < $5)
    AND (r.id IS NULL OR r.currency<>'HTG' OR r.decimals<>2 OR (p.card_id IS NULL AND
      CASE e.meter WHEN 'receive_lpn' THEN r.receive_lpn WHEN 'putaway_lpn' THEN r.putaway_lpn WHEN 'pick_unit' THEN r.pick_unit
        WHEN 'pack_order' THEN r.pack_order WHEN 'ship_order' THEN r.ship_order ELSE 0 END>0)))::int AS events,
   (SELECT count(*) FROM generate_series(greatest(($3::timestamptz AT TIME ZONE 'UTC')::date+1,coalesce($4::date,($3::timestamptz AT TIME ZONE 'UTC')::date+1)),
     least((clock_timestamp() AT TIME ZONE 'UTC')::date-1,coalesce($5::date-1,(clock_timestamp() AT TIME ZONE 'UTC')::date-1)),'1 day') d(day)
    LEFT JOIN wms_approved_rates r ON r.custody_id=$1 AND d.day::date>=r.valid_from AND d.day::date<r.valid_until
    LEFT JOIN hub_meter_policies p ON p.card_id=r.id AND p.custody_id=$1 AND p.accepted_by=$2 AND d.day::date>(p.accepted_at AT TIME ZONE 'UTC')::date
    WHERE (r.id IS NULL OR r.currency<>'HTG' OR r.decimals<>2 OR (r.on_hand_lpn_day>0 AND p.card_id IS NULL))
      AND EXISTS(SELECT 1 FROM wms_inventory_ledger w WHERE w.custody_id=$1
        AND w.created_at < (d.day::date+1)::timestamp AT TIME ZONE 'UTC'
        GROUP BY w.line_id HAVING sum(w.book_delta)>0))::int AS days`,[custodyId,actorUserId,first.at,start,end]);
 return result;
}
async function createInvoice(db,{custodyId,actorUserId,body}){
 assertHubOperationsEnabled();shape(body,['requestId','periodStart','periodEnd','confirmed']);check(body.confirmed===true,'confirmation',400);
 const id=uuid(body.requestId),start=date(body.periodStart),end=date(body.periodEnd),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
 check(start<end&&end<=tomorrow&&(Date.parse(end)-Date.parse(start))/86400000<=31,'period',400);
 const s=await scope(db,custodyId,actorUserId,'operator');
 // The invoice and consumption acknowledgments must commit together.
 // This trusted app transaction calls the existing SECURITY DEFINER
 // wms_record_charge only for server-selected scoped event/day IDs; it
 // never inserts raw ledger charges or accepts meter/rate/quantity overrides.
 // WMS restricted runtime roles receive no billing-table write privilege.
 // Serialize by custody even with concurrent operator requests.
 await one(db,'SELECT id FROM wms_custodies WHERE id=$1 FOR UPDATE',[s.id]);
 const {rows:[prior]}=await db.query('SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i WHERE id=$1 FOR UPDATE',[id]);
 if(prior){check(prior.custody_id===s.id&&prior.issued_by===actorUserId&&prior.period_start===start&&prior.period_end===end,'conflict');return {...await invoiceView(db,prior),replayed:true};}
 const gaps=await coverageGaps(db,{custodyId:s.id,actorUserId:s.merchant_user_id,start,end});check(gaps.events+gaps.days===0,'uncovered_sources');
 const {rows:events}=await db.query(`SELECT e.event_id FROM wms_charge_sources e JOIN wms_approved_rates r ON r.custody_id=e.custody_id
   AND r.valid_from<=(e.occurred_at AT TIME ZONE 'UTC')::date AND r.valid_until>(e.occurred_at AT TIME ZONE 'UTC')::date
 JOIN hub_meter_policies p ON p.card_id=r.id AND p.accepted_at IS NOT NULL AND p.accepted_at<=e.occurred_at AND p.accepted_by=$4
 WHERE e.custody_id=$1 AND (e.occurred_at AT TIME ZONE 'UTC')::date >= $2 AND (e.occurred_at AT TIME ZONE 'UTC')::date < $3
   AND NOT EXISTS(SELECT FROM wms_unbilled u WHERE u.event_id=e.event_id)
 ORDER BY e.occurred_at,e.event_id LIMIT 1001`,[s.id,start,end,s.merchant_user_id]);
 check(events.length<=1000,'period_too_large',400);
 for(const e of events){const ack=await one(db,'SELECT outcome,charge_id FROM wms_record_charge($1,$2,NULL)',[s.id,e.event_id],'charge');check(ack.outcome!=='unpriced','unpriced');}
 const {rows:days}=await db.query(`SELECT d.day::date::text storage_day FROM generate_series($2::date::timestamp,($3::date-1)::timestamp,'1 day') d(day)
 JOIN wms_approved_rates r ON r.custody_id=$1 AND d.day::date>=r.valid_from AND d.day::date<r.valid_until
 JOIN hub_meter_policies p ON p.card_id=r.id AND p.accepted_at IS NOT NULL AND d.day::date>(p.accepted_at AT TIME ZONE 'UTC')::date AND p.accepted_by=$4
 WHERE d.day::date<(clock_timestamp() AT TIME ZONE 'UTC')::date AND r.on_hand_lpn_day>0
 AND NOT EXISTS(SELECT FROM wms_unbilled u WHERE u.custody_id=$1 AND u.storage_day=d.day::date) ORDER BY d.day`,[s.id,start,end,s.merchant_user_id]);
 for(const d of days){const ack=await one(db,'SELECT outcome,charge_id FROM wms_record_charge($1,NULL,$2)',[s.id,d.storage_day],'charge');check(ack.outcome!=='unpriced','unpriced');}
 const {rows:l}=await db.query(lineSql+` WHERE u.custody_id=$1 AND u.service_day>=$2 AND u.service_day<$3 AND hub_meter_charge_eligible(u.id,$1)
   AND EXISTS(SELECT FROM hub_meter_policies p WHERE p.card_id=u.card_id AND p.custody_id=u.custody_id AND p.accepted_by=$4)
   AND NOT EXISTS(SELECT FROM hub_meter_invoice_lines x WHERE x.charge_id=u.id) ORDER BY u.service_day,u.seq,u.id LIMIT 1001`,[s.id,start,end,s.merchant_user_id]);
 check(l.length<=1000,'period_too_large',400);
 if(!l.length)return {state:'no_unbilled',invoice:null};
 const total=l.reduce((n,x)=>n+BigInt(x.amount_minor),0n);check(total>0n&&total<=2147483647n,'amount');
 const i={id,custody_id:s.id,merchant_user_id:s.merchant_user_id,operator_business_id:s.operator_business_id,period_start:start,period_end:end,total_minor:String(total)};
 const digest=invoiceHash(i,l);
 await db.query(`INSERT INTO hub_meter_invoices(id,custody_id,merchant_user_id,operator_business_id,issued_by,period_start,period_end,total_minor,digest)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,s.id,s.merchant_user_id,s.operator_business_id,actorUserId,start,end,String(total),Buffer.from(digest,'hex')]);
 await db.query(`INSERT INTO hub_meter_invoice_lines(invoice_id,custody_id,charge_id,line_no)
 SELECT $1,$2,x.id,x.ordinality::integer FROM unnest($3::uuid[]) WITH ORDINALITY x(id,ordinality)`,[id,s.id,l.map(x=>x.charge_id)]);
 await db.query("UPDATE hub_meter_invoices SET state='issued',sealed_at=clock_timestamp() WHERE id=$1",[id]);
 return invoiceView(db,await getInvoice(db,id,s.id));
}
async function payInvoice(db,{custodyId,actorUserId,invoiceId,body}){
 assertHubOperationsEnabled();shape(body,['digest','acceptedMinor','currency','confirmed']);check(body.confirmed===true&&body.currency==='HTG','confirmation',400);
 const s=await scope(db,custodyId,actorUserId,'merchant');const i=await getInvoice(db,invoiceId,s.id,true);
 check(i.merchant_user_id===actorUserId&&String(i.operator_business_id)===String(s.operator_business_id),'scope',403);
 sameDigest(Buffer.from(i.digest).toString('hex'),body.digest);check(money(body.acceptedMinor)===BigInt(i.total_minor),'terms',400);
 const l=await lines(db,i.id);sameDigest(invoiceHash(i,l),body.digest);
 if(i.purchase_id){const existing=await invoiceView(db,i);check(!existing.reconciliationRequired,'journal');return {...existing,replayed:true};}
 check(i.state==='issued','state');
 check(!(await db.query("SELECT 1 FROM hub_meter_invoice_disputes WHERE invoice_id=$1 AND state='open'",[i.id])).rowCount,'disputed');
 check((await resolveAccess('creditWallet',{id:actorUserId})).allowed,'credit_access',403);
 const result=await spendWithCreditInTransaction(db,{participantRef:{type:'rental_seller',subjectId:String(i.operator_business_id)},customerId:actorUserId,
   actorUserId,amountCents:Number(i.total_minor),currency:'HTG',surface:'rentals',mode:'debit',orderType:'rentals',country:'HT',
   referenceType:'hub_meter_invoice',referenceId:i.id,idempotencyKey:'hub-meter-invoice:'+i.id,metadata:{hubInvoiceDigest:body.digest}});
 const p=result.purchase?.transaction;check(p?.id&&p.status==='posted'&&p.currencyCode==='HTG'&&p.transactionType==='purchase'&&
   p.referenceType==='hub_meter_invoice'&&p.referenceId===i.id&&p.amountCents===Number(i.total_minor),'journal');
 await db.query("UPDATE hub_meter_invoices SET state='paid',purchase_id=$2,paid_at=clock_timestamp() WHERE id=$1",[i.id,p.id]);
 return invoiceView(db,await getInvoice(db,i.id,s.id));
}
async function disputeInvoice(db,{custodyId,actorUserId,invoiceId,body}){
 shape(body,['reasonCode','confirmed']);check(body.confirmed===true&&['incorrect_meter','incorrect_quantity','incorrect_rate','duplicate','other'].includes(body.reasonCode),'reason',400);
 await one(db,'SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL',[uuid(actorUserId)]);const i=await getInvoice(db,invoiceId,custodyId,true);
 check(i.merchant_user_id===actorUserId&&['issued','paid'].includes(i.state),'state');
 const {rows:[old]}=await db.query('SELECT * FROM hub_meter_invoice_disputes WHERE invoice_id=$1',[i.id]);
 if(old){check(old.actor_id===actorUserId&&old.reason_code===body.reasonCode,'conflict');return invoiceView(db,i);}
 await db.query('INSERT INTO hub_meter_invoice_disputes(invoice_id,actor_id,reason_code) VALUES($1,$2,$3)',[i.id,actorUserId,body.reasonCode]);return invoiceView(db,i);
}
async function reviewDispute(db,{custodyId,actorUserId,invoiceId,body}){
 // Existing authorized protective reversal remains available on pause.
 shape(body,['decision','digest','confirmed']);check(body.confirmed===true&&['dismiss','void','refund'].includes(body.decision),'decision',400);
 await independentAdmin(db,custodyId,actorUserId);const i=await getInvoice(db,invoiceId,custodyId,true);sameDigest(Buffer.from(i.digest).toString('hex'),body.digest);
 check(i.issued_by!==actorUserId&&i.merchant_user_id!==actorUserId,'scope',403);
 const d=await one(db,'SELECT * FROM hub_meter_invoice_disputes WHERE invoice_id=$1 FOR UPDATE',[i.id],'dispute',404);
 const target={dismiss:'dismissed',void:'voided',refund:'refunded'}[body.decision];
 if(d.state!== 'open'){check(d.state===target&&d.reviewer_id===actorUserId,'state');return invoiceView(db,i);}
 if(body.decision==='void'){check(i.state==='issued','state');await db.query("UPDATE hub_meter_invoices SET state='void',closed_at=clock_timestamp() WHERE id=$1",[i.id]);}
 if(body.decision==='refund'){
   check(i.state==='paid','state');const e=await evidence(db,i,true);check(e.verified&&e.purchase,'journal');
   const remaining=BigInt(i.total_minor)-BigInt(e.refundedMinor);let refundId=e.lastRefund;
   if(remaining>0n){const r=await credit.refundCreditInTransaction(db,{purchaseTransactionId:i.purchase_id,amountCents:Number(remaining),idempotencyKey:'hub-meter-refund:'+i.id,
     actorType:'admin',actorUserId,reason:'Independently approved meter invoice dispute refund'});
     check(r.transaction?.status==='posted'&&r.transaction.currencyCode==='HTG','journal');refundId=r.transaction.id;}
   check(refundId,'journal');await db.query("UPDATE hub_meter_invoices SET state='refunded',refund_id=$2,closed_at=clock_timestamp() WHERE id=$1",[i.id,refundId]);
 }
 await db.query('UPDATE hub_meter_invoice_disputes SET state=$2,reviewer_id=$3,reviewed_at=clock_timestamp() WHERE invoice_id=$1',[i.id,target,actorUserId]);
 return invoiceView(db,await getInvoice(db,i.id,custodyId));
}
async function statementMeterCosts(db,{custodyId,actorUserId}){
 // Called after canonical merchant custody authorization in statement.
 const {rows}=await db.query("SELECT i.*,period_start::text,period_end::text FROM hub_meter_invoices i WHERE custody_id=$1 AND merchant_user_id=$2 AND state<>'draft' ORDER BY cutoff_at,id",[custodyId,actorUserId]);
 let paid=0n,refunded=0n,unpaid=0n,inconsistent=0;
 for(const i of rows){
  const e=await evidence(db,i);const ls=await lines(db,i.id);
  if(!e.verified||invoiceHash(i,ls)!==Buffer.from(i.digest).toString('hex')){inconsistent++;continue;}
  paid+=BigInt(e.paidMinor);refunded+=BigInt(e.refundedMinor);
  if(i.state==='issued')unpaid+=BigInt(i.total_minor);
  if((await db.query("SELECT 1 FROM hub_meter_invoice_disputes WHERE invoice_id=$1 AND state='open'",[i.id])).rowCount)inconsistent++;
 }
 const known=await one(db,`SELECT coalesce(sum(u.amount_minor),0)::text AS amount FROM wms_unbilled u
  JOIN hub_meter_policies p ON p.card_id=u.card_id AND p.custody_id=u.custody_id AND p.accepted_by=$2
  WHERE u.custody_id=$1 AND hub_meter_charge_eligible(u.id,$1)
   AND NOT EXISTS(SELECT FROM hub_meter_invoice_lines l WHERE l.charge_id=u.id)`,[custodyId,actorUserId]);
 const pending=await one(db,`SELECT (SELECT count(*) FROM wms_charge_sources e JOIN wms_approved_rates r ON r.custody_id=e.custody_id
  AND r.valid_from<=(e.occurred_at AT TIME ZONE 'UTC')::date AND r.valid_until>(e.occurred_at AT TIME ZONE 'UTC')::date
  JOIN hub_meter_policies p ON p.card_id=r.id AND p.accepted_by=$2 AND e.occurred_at>=p.accepted_at
  WHERE e.custody_id=$1 AND CASE e.meter WHEN 'receive_lpn' THEN r.receive_lpn WHEN 'putaway_lpn' THEN r.putaway_lpn
    WHEN 'pick_unit' THEN r.pick_unit WHEN 'pack_order' THEN r.pack_order WHEN 'ship_order' THEN r.ship_order ELSE 0 END>0
  AND NOT EXISTS(SELECT FROM wms_unbilled u WHERE u.event_id=e.event_id))::int
  +(SELECT count(*) FROM hub_meter_policies p JOIN wms_approved_rates r ON r.id=p.card_id
    CROSS JOIN LATERAL generate_series(greatest(r.valid_from,(p.accepted_at AT TIME ZONE 'UTC')::date),
      least(r.valid_until-1,(clock_timestamp() AT TIME ZONE 'UTC')::date-1),'1 day') d(day)
    WHERE p.custody_id=$1 AND p.accepted_by=$2 AND r.on_hand_lpn_day>0
      AND d.day::date>(p.accepted_at AT TIME ZONE 'UTC')::date
      AND NOT EXISTS(SELECT FROM wms_unbilled u WHERE u.custody_id=$1 AND u.storage_day=d.day::date))::int AS count`,[custodyId,actorUserId]);
 const gaps=await coverageGaps(db,{custodyId,actorUserId});
 inconsistent+=pending.count+gaps.events+gaps.days;
 const unbilled=BigInt(known.amount);
 // Known unbilled and unpaid are distinct liabilities. Open disputes and
 // missing closed-day/event evidence invalidate complete margin.
 return {paidMinor:String(paid),refundedMinor:String(refunded),netMinor:String(paid-refunded),unpaidMinor:String(unpaid),
  unbilledMinor:String(unbilled),uncoveredEvents:gaps.events,uncoveredStorageDays:gaps.days,reconciliationRequiredCount:inconsistent, incomplete:inconsistent>0||unbilled>0n};
}
module.exports={offerPolicy,acceptPolicy,adminCandidates,adminDisputes,myInvoices,workspace,createInvoice,payInvoice,disputeInvoice,reviewDispute,statementMeterCosts};

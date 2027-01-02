'use strict';

// Synthetic completed provider reconciliation for native driver/dispatch tests.
// This is not a production payment entrypoint. No Stripe request or credential
// is involved. The exact canonical funding guard must see the same obligation,
// capture journal, actor, amount and provider identities as actual reconciliation.
async function seedCapturedDeliveryPayment(db,job){
 const raw=process.env.STATEMENT_TEST_DATABASE_URL||'';
 let url;try{url=new URL(raw);}catch{throw Error('Delivery funding fixture requires a disposable database');}
 // The courier receipt gate runs against its own migrated clone. Match its
 // exact URL contract without relaxing the existing statement fixture names.
 const receiptClone=['/marketplace_courier_receipt_test','/procurement_reconciliation_test'].includes(url.pathname)&&!url.search&&!url.hash;
 if(process.env.NODE_ENV!=='test'||!['postgres:','postgresql:'].includes(url.protocol)||
    !['127.0.0.1','localhost','[::1]'].includes(url.hostname)||
    !(receiptClone||/^\/credit_statement_test(_pr804_d|_group9g)?$/.test(url.pathname)))
  throw Error('Delivery funding fixture requires a disposable database');
 const {rows:[scope]}=await db.query('SELECT current_database() AS name');
 if(scope?.name!==url.pathname.slice(1))throw Error('Incorrect delivery funding fixture database');
 if(!job?.id||!job.customer_user_id||!Number.isSafeInteger(Number(job.customer_total_cents))||Number(job.customer_total_cents)<1)
  throw Error('Delivery funding fixture requires the exact persisted job');
 const intent='pi_fixture_delivery_'+job.id,charge='ch_fixture_delivery_'+job.id;
 const {rows:[proof]}=await db.query(`WITH payment AS (
  INSERT INTO delivery_payments(delivery_job_id,delivery_extra_id,customer_user_id,amount_cents,currency,provider,
     status,captured_at,idempotency_key,service_version,payment_intent_id,charge_id)
  SELECT j.id,NULL,j.customer_user_id,j.customer_total_cents,'USD','stripe','paid',
      COALESCE(j.picked_up_at - INTERVAL '1 second',NOW()),$4,1,$5,$6
  FROM delivery_jobs j WHERE j.id=$1 AND j.customer_user_id=$2 AND j.customer_total_cents=$3
    AND NOT EXISTS(SELECT 1 FROM delivery_payments p WHERE p.delivery_job_id=j.id AND p.delivery_extra_id IS NULL)
  RETURNING *
 ), journal AS (
  INSERT INTO platform_ledger(source_type,amount_cents,currency,user_id,stripe_payment_intent_id,stripe_charge_id,description,metadata,created_at)
  SELECT 'delivery_payment',p.amount_cents,'usd',p.customer_user_id,p.payment_intent_id,p.charge_id,
    'Synthetic fixture capture',jsonb_build_object('deliveryLedgerKey','delivery:'||p.id||':capture',
    'deliveryPaymentId',p.id::text,'deliveryJobId',p.delivery_job_id::text,'deliveryExtraId',NULL::bigint,'currency','USD','grossCollection',true),p.captured_at
  FROM payment p RETURNING id
 )
 SELECT p.id,p.captured_at,j.id AS ledger_id FROM payment p CROSS JOIN journal j`,
 [job.id,job.customer_user_id,Number(job.customer_total_cents),'synthetic-capture:'+job.id,intent,charge]);
 if(!proof)throw Error('Delivery funding synthetic capture did not match exact job or already exists');
 return proof;
}
module.exports={seedCapturedDeliveryPayment};

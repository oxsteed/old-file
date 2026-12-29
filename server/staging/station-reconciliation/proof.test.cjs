'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {Client}=require('pg');
const fs=require('node:fs');
const socket=fs.realpathSync(process.env.STATION_CLOSE_TEST_SOCKET || '/nonexistent');
assert.match(socket,/^\/(?:private\/)?tmp\/oxsteed-station-close\.[A-Za-z0-9]{8}$/);
const connect=async(user='synthetic')=>{
  const db=new Client({host:socket,database:'station_close_fixture',user,statement_timeout:5000});
  await db.connect();
  const {rows:[actual]}=await db.query("SELECT current_database() AS db,inet_server_addr() AS ip" + (user==='synthetic' ? ",current_setting('data_directory') AS dir" : ''));
  assert.equal(actual.db,'station_close_fixture');assert.equal(actual.ip,null);
  if (user==='synthetic') assert.equal(fs.realpathSync(actual.dir),socket+'/data');
  return db;
};
const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const date1='2026-12-29T09:00:00Z', date2='2026-12-29T17:00:00Z', mid='2026-12-29T12:00:00Z';
const later='2026-12-29T13:00:00Z';
const params=(db,q,args)=>db.query(q,args);
async function seed(db,{b,currency,reviewer,opening,sale,refund,cashin,amount,fee,bank,closing}) {
  const station=id(b+1),link=id(b+2),lead=id(b+3),duty=id(b+4),op=id(b+5),cl=id(b+6),scope=id(b+7);
  const customer=id(b+8),owner=id(b+9),counter1=id(b+10),counter2=id(b+11);
  const count1=id(b+12),count2=id(b+13),txIn=id(b+14),txOut=id(b+15),proofIn=id(b+16),proofOut=id(b+17),journalIn=id(b+18),journalOut=id(b+19);
  const business=b+20,restaurant=b+21,location=b+22,shift=b+23,order=b+24,payment=b+25,refundId=b+26,drop=b+27,wallet=b+28,treasury=b+29;
  const country=currency==='HTG'?'HT':'KW';
  await params(db,'INSERT INTO credit_stations VALUES($1,$2,$3)',[station,owner,country]);
  await params(db,'INSERT INTO food_restaurants VALUES($1,$2)',[restaurant,business]);
  await params(db,'INSERT INTO restaurant_locations VALUES($1,$2,$3)',[location,restaurant,country]);
  await params(db,'INSERT INTO businesses VALUES($1,$2)',[business,owner]);
  await params(db,'INSERT INTO le_towns VALUES($1,$2)',[id(b+38),country]);
  await params(db,'INSERT INTO le_operators VALUES($1,$2,$3)',[id(b+39),id(b+38),owner]);
  await params(db,"INSERT INTO le_facilities VALUES($1,$2,$3,'service_center')",[id(b+30),id(b+38),id(b+39)]);
  await params(db,"INSERT INTO staffed_station.links VALUES($1,$2,$3,$4,$5,$6,tstzrange('2026-12-01','2027-01-01','[)'))",[link,id(b+30),business,owner,station,location]);
  await params(db,'INSERT INTO staffed_station.duties VALUES($1,$2,$3,true)',[duty,link,lead]);
  await params(db,"INSERT INTO staffed_station.events VALUES($1,$2,NULL,$3,'open','ready',$4),($5,$2,$1,$3,'close','closed',$6)",[op,link,duty,date1,cl,date2]);
  await params(db,"INSERT INTO restaurant_pos_shifts VALUES($1,$2,$3,$4,'closed',$5,$6,$7,$8)",[shift,restaurant,location,lead,opening,closing,date1,date2]);
  await params(db,'INSERT INTO station_close_review.scope VALUES($1,$2,$3,$4,$5,$6,$7)',[scope,link,op,cl,shift,currency,reviewer]);
  await params(db,"INSERT INTO station_close_review.count_proof VALUES($1,'opening',$2,$3,$4,$5),($1,'closing',$6,$7,$8,$5)",[scope,count1,counter1,date1,currency,count2,counter2,date2]);
  // All denominations/counts are synthetic native minor units, not actual
  // currency denomination lists or hardware/cash evidence.
  await params(db,'INSERT INTO station_close_review.count_notes VALUES($1,1,$2),($3,1,$4)',[count1,opening,count2,closing]);
  await params(db,'INSERT INTO food_orders VALUES($1,$2,$3,$4,0,0,0,$5)',[order,restaurant,location,currency,sale]);
  await params(db,"INSERT INTO restaurant_pos_payments VALUES($1,$2,$3,$4,$5,'cash','recorded',$6,NULL,$7,'{}',$8),($9,$2,$3,$4,$5,'refund','recorded',$7,NULL,0,jsonb_build_object('originalPaymentId',$1::text,'amountBasis','cash'),$10)",[payment,restaurant,location,shift,order,sale,refund,mid,refundId,later]);
  await params(db,"INSERT INTO restaurant_pos_drawer_events VALUES($1,$2,$3,'cash_drop',$4,$5)",[drop,restaurant,shift,bank,later]);
  await params(db,'INSERT INTO station_close_review.bank_receipt VALUES($1,$2,$3,$4,$5,$6)',[drop,scope,id(b+31),currency,bank,later]);
  await params(db,"INSERT INTO credit_station_transactions VALUES($1,$2,$3,'cash_in',$4,0,$5,'completed',NULL,'{}',$6),($7,$2,$3,'cash_out',$8,$9,$5,'completed',NULL,'{}',$10)",[txIn,station,customer,cashin,currency,mid,txOut,amount,fee,later]);
  await params(db,"INSERT INTO station_close_review.handoff VALUES($1,$2,$3,$4,$5,$6,$7,true,$8),($9,$2,$10,$4,$5,$6,$7,true,$11)",[txIn,scope,proofIn,currency,lead,customer,counter2,mid,txOut,proofOut,later]);
  await params(db,'INSERT INTO station_close_review.handoff_notes VALUES($1,1,$2),($3,1,$4)',[proofIn,cashin,proofOut,amount-fee]);
  await params(db,"INSERT INTO oxsteed_credit_accounts VALUES($1,'customer_wallet',$2,NULL,$3),($4,'platform_treasury',NULL,NULL,$3)",[wallet,customer,currency,treasury]);
  await params(db,"INSERT INTO oxsteed_credit_transactions VALUES($1,'load','posted',$2,$3,$4,$5,'station_transaction',$6,$7),($8,'cash_out','posted',$3,$2,$9,$5,'station_transaction',$10,$11)",[journalIn,treasury,wallet,cashin,currency,txIn,mid,journalOut,amount,txOut,later]);
  await params(db,"INSERT INTO oxsteed_credit_transaction_entries VALUES($1,$2,$3,'debit',$4),($5,$2,$6,'credit',$4),($7,$8,$6,'debit',$9),($10,$8,$3,'credit',$9)",[b+32,journalIn,treasury,cashin,b+33,wallet,b+34,journalOut,amount,b+35]);
  await params(db,"INSERT INTO credit_station_inventory VALUES($1,$2,$3,0,$4)",[station,currency,20000-cashin+amount,later]);
  await params(db,"INSERT INTO station_close_review.digital_observation VALUES($1,$2,$3,$4,$5,$6,20000,$7,0,0)",[scope,currency,id(b+36),id(b+37),date1,date2,20000-cashin+amount]);
  return {station,link,lead,duty,op,cl,scope,customer,owner,count1,count2,txIn,txOut,proofIn,proofOut,journalIn,journalOut,business,restaurant,location,shift,order,payment,refundId,drop,wallet,treasury};
}
async function assess(db,scope){return (await db.query('SELECT station_close_review.assess($1) AS result',[scope])).rows[0].result;}
test('native synthetic Station counter reconciliation and no authority',async t=>{
  const db=await connect(), finance=await connect('finance_fixture'), foreign=await connect('foreign_fixture'), clerk=await connect('clerk_fixture');
  const a=await seed(db,{b:100,currency:'HTG',reviewer:'finance_fixture',opening:10000,sale:8000,refund:1200,cashin:5000,amount:4000,fee:40,bank:6000,closing:11840});
  const b=await seed(db,{b:200,currency:'KWD',reviewer:'foreign_fixture',opening:1005,sale:2001,refund:501,cashin:1002,amount:999,fee:9,bank:500,closing:2017});
  try{
    await t.test('separate currency exact minor units, shift and independent counted cash, liabilities not sales',async()=>{
      const first=await assess(finance,a.scope);
      assert.deepEqual(first,{
        currency:'HTG',opening_minor:'10000',cash_sales_minor:'8000',cash_refunds_minor:'1200',bank_deposits_minor:'6000',
        credit_cash_in_minor:'5000',credit_cash_out_minor:'3960',operator_spread_minor:'40',
        customer_wallet_delta_minor:'1000',platform_treasury_delta_minor:'-1000',closing_minor:'11840',digital_inventory_delta_minor:'-1000',
        result:'counter_evidence_consistent_fixture_only',site_closed:false,platform_income_verified:false,merchant_payables_verified:false,taxes_verified:false,receivables_verified:false,escrow_verified:false,financial_authority:false});
      const second=await assess(foreign,b.scope);
      assert.equal(second.currency,'KWD');assert.equal(second.closing_minor,'2017');assert.equal(second.operator_spread_minor,'9');
      assert.equal(second.customer_wallet_delta_minor,'3');assert.equal(second.digital_inventory_delta_minor,'-3');
      assert.equal(second.cash_sales_minor,'2001');
      assert.deepEqual(await assess(finance,a.scope),first,'repeat review creates no financial authority');
    });
    await t.test('wrong actor and scope cannot read sources or write a certificate',async()=>{
      for(const [role,scope] of [[finance,b.scope],[foreign,a.scope],[clerk,a.scope]]) await assert.rejects(assess(role,scope),{code:'42501'});
      await assert.rejects(finance.query('SELECT * FROM public.credit_station_transactions'),{code:'42501'});
      await assert.rejects(finance.query('INSERT INTO station_close_review.exception VALUES($1,\'lie\',\'resolved\')',[a.scope]),{code:'42501'});
      await assert.rejects(finance.query('SET ROLE synthetic'),{code:'42501'});
    });
    async function mismatch(name,mutate,undo,match){
      await t.test(name,async()=>{
        await mutate();
        try { await assert.rejects(assess(finance,a.scope),e=>e.code==='23514' && match.test(e.message)); }
        finally {await undo();}
        assert.equal((await assess(finance,a.scope)).financial_authority,false);
      });
    }
    const change=(q,args)=>()=>db.query(q,args);
    await mismatch('lead cannot attest their own independent physical count',change('UPDATE station_close_review.count_proof SET count_by=$2 WHERE proof_id=$1',[a.count1,a.lead]),change('UPDATE station_close_review.count_proof SET count_by=$2 WHERE proof_id=$1',[a.count1,id(110)]),/opening count not independently/);
    await mismatch('physical count currency cannot be substituted',change("UPDATE station_close_review.count_proof SET currency_code='KWD' WHERE proof_id=$1",[a.count2]),change("UPDATE station_close_review.count_proof SET currency_code='HTG' WHERE proof_id=$1",[a.count2]),/closing count not independently/);
    await mismatch('partial handoff not inferred or compensated',change('UPDATE station_close_review.handoff_notes SET note_quantity=3900 WHERE proof_id=$1',[a.proofOut]),change('UPDATE station_close_review.handoff_notes SET note_quantity=3960 WHERE proof_id=$1',[a.proofOut]),/handoff discrepancy/);
    await t.test('short handoff plus hypothetical changed-money record does not authorize compensation',async()=>{
      await db.query('UPDATE station_close_review.handoff_notes SET note_quantity=3900 WHERE proof_id=$1',[a.proofOut]);
      try {
        await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,'load','posted',$2,$3,60,'HTG','station_reversal',$4,$5)",[id(9999),a.treasury,a.wallet,a.txOut,later]);
        await assert.rejects(assess(finance,a.scope),e=>e.code==='23514' && /handoff discrepancy/.test(e.message));
      } finally {
        await db.query('DELETE FROM oxsteed_credit_transactions WHERE id=$1',[id(9999)]);
        await db.query('UPDATE station_close_review.handoff_notes SET note_quantity=3960 WHERE proof_id=$1',[a.proofOut]);
      }
    });
    await mismatch('missing customer acknowledgement blocks',change('UPDATE station_close_review.handoff SET acknowledged=false WHERE station_tx_id=$1',[a.txOut]),change('UPDATE station_close_review.handoff SET acknowledged=true WHERE station_tx_id=$1',[a.txOut]),/acknowledged/);
    await mismatch('cross-currency journal fails',change("UPDATE oxsteed_credit_transactions SET currency_code='KWD' WHERE id=$1",[a.journalOut]),change("UPDATE oxsteed_credit_transactions SET currency_code='HTG' WHERE id=$1",[a.journalOut]),/journal mismatch/);
    await mismatch('ledger entries must match exact posted amount',change("UPDATE oxsteed_credit_transaction_entries SET amount_cents=3999 WHERE transaction_id=$1 AND entry_side='debit'",[a.journalOut]),change("UPDATE oxsteed_credit_transaction_entries SET amount_cents=4000 WHERE transaction_id=$1 AND entry_side='debit'",[a.journalOut]),/entries incomplete/);
    await mismatch('missing bank acknowledgement or wrong amount is not a deposit',change('UPDATE station_close_review.bank_receipt SET amount_minor=5999 WHERE drawer_event_id=$1',[a.drop]),change('UPDATE station_close_review.bank_receipt SET amount_minor=6000 WHERE drawer_event_id=$1',[a.drop]),/bank acceptance/);
    await mismatch('partial refund cannot be assigned to wrong sale',change("UPDATE restaurant_pos_payments SET metadata=jsonb_build_object('originalPaymentId','9999','amountBasis','cash') WHERE id=$1",[a.refundId]),change("UPDATE restaurant_pos_payments SET metadata=jsonb_build_object('originalPaymentId',$2::text,'amountBasis','cash') WHERE id=$1",[a.refundId,a.payment]),/refund/);
    await mismatch('unresolved exception cannot certify site',change("INSERT INTO station_close_review.exception VALUES($1,'physical_discrepancy','acknowledged')",[a.scope]),change("DELETE FROM station_close_review.exception WHERE scope_id=$1 AND code='physical_discrepancy'",[a.scope]),/unresolved exception/);
    await mismatch('different count from journal-derived physical close blocks',async()=>{await db.query('UPDATE station_close_review.count_notes SET note_quantity=11839 WHERE proof_id=$1',[a.count2]);await db.query('UPDATE restaurant_pos_shifts SET closing_cash_cents=11839 WHERE id=$1',[a.shift]);},async()=>{await db.query('UPDATE station_close_review.count_notes SET note_quantity=11840 WHERE proof_id=$1',[a.count2]);await db.query('UPDATE restaurant_pos_shifts SET closing_cash_cents=11840 WHERE id=$1',[a.shift]);},/reconciliation discrepancy/);
    await mismatch('close observation may not be substituted for actual staff chain',change('UPDATE staffed_station.events SET previous_id=NULL WHERE request_id=$1',[a.cl]),change('UPDATE staffed_station.events SET previous_id=$2 WHERE request_id=$1',[a.cl,a.op]),/shift identity/);
    await mismatch('foreign country or owner drift invalidates exact Station site link',change("UPDATE credit_stations SET country_code='KW' WHERE id=$1",[a.station]),change("UPDATE credit_stations SET country_code='HT' WHERE id=$1",[a.station]),/shift identity/);
    await mismatch('unsupported fee or tax cannot be counted as platform revenue',change('UPDATE food_orders SET platform_fee_cents=1 WHERE id=$1',[a.order]),change('UPDATE food_orders SET platform_fee_cents=0 WHERE id=$1',[a.order]),/unproved/);
    await mismatch('digital prepaid inventory mismatch is not treated as counted cash',change('UPDATE credit_station_inventory SET balance_minor=18999 WHERE station_id=$1',[a.station]),change('UPDATE credit_station_inventory SET balance_minor=19000 WHERE station_id=$1',[a.station]),/digital inventory discrepancy/);
    await mismatch('outstanding digital reservation prevents evidence-consistent review',change("INSERT INTO credit_station_reservations VALUES($1,$2,'HTG','active')",[id(999),a.station]),change('DELETE FROM credit_station_reservations WHERE id=$1',[id(999)]),/unresolved hold/);
    await mismatch('two equal debit entries do not substitute for a balanced journal',change("UPDATE oxsteed_credit_transaction_entries SET entry_side='debit',account_id=$2 WHERE transaction_id=$1 AND entry_side='credit'",[a.journalOut,a.wallet]),change("UPDATE oxsteed_credit_transaction_entries SET entry_side='credit',account_id=$2 WHERE transaction_id=$1 AND id=$3",[a.journalOut,a.treasury,a.business+15]),/entries incomplete/);
    await t.test('read waits for source writer and re-reads committed discrepancy',async()=>{
      await db.query('BEGIN');
      let settled=false;
      try {
        await db.query('UPDATE station_close_review.handoff_notes SET note_quantity=100 WHERE proof_id=$1',[a.proofOut]);
        const pending=assess(finance,a.scope).then(v=>({v}),e=>({e})).finally(()=>{settled=true;});
        await new Promise(r=>setTimeout(r,120)); assert.equal(settled,false);
        await db.query('COMMIT');
        const outcome=await pending;
        assert.equal(outcome.e?.code,'23514');assert.match(outcome.e.message,/handoff discrepancy/);
      } finally {
        await db.query('ROLLBACK');
        await db.query('UPDATE station_close_review.handoff_notes SET note_quantity=3960 WHERE proof_id=$1',[a.proofOut]);
      }
    });
    await t.test('stale snapshot is refused before reader locks',async()=>{
      await finance.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      try {await assert.rejects(assess(finance,a.scope),{code:'42501'});}
      finally {await finance.query('ROLLBACK');}
    });
  } finally {await Promise.all([db.end(),finance.end(),foreign.end(),clerk.end()]);}
});

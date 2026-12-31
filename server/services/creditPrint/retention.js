'use strict';
const pool=require('../../db');
const {withTransaction}=require('../../utils/transaction');
const TERMINAL_CARD="('lost','stolen','revoked','expired')";
const stale = `e.expires_at <= clock_timestamp() OR c.status IN ${TERMINAL_CARD} OR (c.expires_at IS NOT NULL AND c.expires_at<=clock_timestamp())`;
// Caller holds the canonical card lock. No sale or ledger rows are changed:
// paid receipts stay historical and the canonical hold worker releases
// outstanding deferred authorizations at expiry.
async function retireExpiredForCard(db,cardId){
  const {rows}=await db.query(`UPDATE credit_print_editions e
    SET state='retired',retired_at=clock_timestamp(),profile_cipher=NULL,pin_hash=NULL,pin_failures=0,locked_until=NULL
    FROM oxsteed_credit_cards c
    WHERE c.id=$1 AND e.card_id=c.id AND e.state<>'retired' AND (${stale})
    RETURNING e.id`,[cardId]);
  for(const row of rows)await db.query("INSERT INTO credit_print_events(edition_id,event) VALUES($1,'retention_retired')",[row.id]);
  return rows.length;
}
async function sweepExpiredPrintEditions({db=pool,limit=100}={}){
  const batch=Math.min(500,Math.max(1,Number.isSafeInteger(limit)?limit:100));
  return withTransaction(db,async client=>{
    // Card then edition, same order as every issuance/spend writer.
    const {rows}=await client.query(`SELECT c.id FROM oxsteed_credit_cards c
      JOIN credit_print_editions e ON e.card_id=c.id AND e.state<>'retired'
      WHERE (${stale}) ORDER BY e.expires_at,c.id LIMIT $1 FOR UPDATE OF c SKIP LOCKED`,[batch]);
    let retired=0;
    for(const c of rows)retired+=await retireExpiredForCard(client,c.id);
    return {retired,selected:rows.length};
  },'credit_print_retention');
}
module.exports={retireExpiredForCard,sweepExpiredPrintEditions};

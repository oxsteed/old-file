'use strict';

// Exercise the actual merchant/holder state machine. Only its I/O boundaries
// are replaced. Signature and PIN primitives are tested separately.
jest.mock('../services/verifyCrypto',()=>({
  signCredential: value=>JSON.stringify(value),
  verifyCredentialToken: value=>({valid:true,payload:JSON.parse(value)})
}));
jest.mock('../middleware/featureFlags',()=>({envFlagEnabled:()=>true}));
jest.mock('../services/access/featureRegistry',()=>({isLevelOn:()=>true,resolveAccess:async()=>({allowed:true})}));
jest.mock('../services/creditParticipantService',()=>({
  resolveParticipant:async db=>({participant:{id:db.terminal.participantId},agreement:{},
    partner:{settlement_currency_code:db.currency,id:'88'}}),
  assertParticipantActive:()=>{},assertSurfaceAllowed:()=>{}
}));
jest.mock('../services/creditPrint/editions',()=>({
  current:async db=>({edition:db.edition,card:db.card}),
  profile:()=>({name:'Sample',photo:'portrait'}),
  event:async(db,_,action)=>db.audit.push(action)
}));
jest.mock('../services/oxsteedCreditCardService',()=>({
  verifyScryptPinHash:async (_,pin)=>pin==='315709',
  assertCardSpendLimits:async(db,_,details)=>{db.limits.push(details);}
}));
// Synthetic ledger boundary; the native suite verifies exact transactional merchant outbox rows.
jest.mock('../services/creditPrint/merchantNotices',()=>({enqueueMerchantNotice:async()=>{}}));
jest.mock('../services/creditPrint/receipts',()=>({enrichReceipt:async(db,_row,receipt)=>db.missingJournal?{...receipt,state:'reconciliation_required',reconciliationRequired:true}:receipt,closeoutAdjustments:async()=>({totals:[],reconciliationRequiredCount:0})}));
jest.mock('../services/creditSpendAdapter',()=>({
  spendWithCreditInTransaction:async(db,args)=>({purchase:db.post(args)})
}));
jest.mock('../services/oxsteedCreditService',()=>({
  assertCreditRailEnabled:async()=>{},
  createCreditHoldInTransaction:async(db,args)=>{
    db.holds++;
    return {hold:{...args,id:'7',status:'active'}};
  },
  releaseCreditHoldSystemInTransaction:async db=>{db.releases++;db.sale.hold_status='released';},
  captureCreditHoldInTransaction:async(db,args)=>({...db.post(args),hold:{id:args.holdId}}),
  refundCreditInTransaction:async(db,args)=>{
    db.refunds++;
    return {transaction:{id:'10',status:'posted',currencyCode:'HTG',amountCents:args.amountCents,
      referenceId:args.purchaseTransactionId}};
  }
}));

const sales=require('../services/creditPrint/sales');
const rules=require('../services/creditPrint/rules');
const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const buyer=id(1),cashier=id(2);
const terminal={id:'t1',name:'Example',cashierId:cashier,participantId:id(3),refund:true,
  reserve:{HTG:{ticket:1000,day:5000}}};
const input={id:id(4),terminal:'t1',merchant:'Example',amountMinor:825,currencyCode:'HTG',editionId:id(5),pin:'315709'};
function check(ok) {if(!ok) throw Error('Unexpected Credit payment outcome');}
async function refuses(fn,code) {
  try {await fn();} catch(err) {
    if(err.code==='credit_print_'+code) return;
    throw err;
  }
  throw Error('Expected refusal '+code);
}
function scenario(title,run) {
  test(title,async()=>{
    const prior=process.env.OXSTEED_PRINT_TERMINALS;
    process.env.OXSTEED_PRINT_TERMINALS=JSON.stringify([terminal]);
    try {await run(fixture());} finally {
      if(prior===undefined) delete process.env.OXSTEED_PRINT_TERMINALS;
      else process.env.OXSTEED_PRINT_TERMINALS=prior;
    }
  });
}
function fixture() {
  return {
    terminal,currency:'HTG',audit:[],limits:[],posts:[],holds:0,releases:0,refunds:0,used:0,
    card:{customer_id:buyer,id:id(6),account_id:'11',wallet_currency:'HTG',credential_last4:'9900'},
    edition:{id:input.editionId,state:'active',pin_failures:0,version:2,expires_at:new Date(Math.floor(Date.now()/1000)*1000+600123)},
    sale:{id:input.id,state:'confirm',amount_minor:825,merchant_name:'Example',terminal_id:'t1',
      edition_id:input.editionId,participant_id:terminal.participantId,currency_code:'HTG',
      customer_id:buyer,cashier_id:cashier,expires_at:new Date(Date.now()+180000)},
    post(args){
      this.posts.push(args);
      return {transaction:{id:'9',transactionType:'purchase',referenceId:args.referenceId,referenceType:args.referenceType,
        debitAccountId:this.card.account_id,amountCents:args.amountCents,currencyCode:args.currency,
        partnerId:'88',status:'posted'}};
    },
    async query(sql,params) {
      if(sql.includes('FROM credit_print_terminals')||sql.includes('FROM credit_print_terminal_pad_digests')) return {rows:[]};
      if(sql.includes('FROM credit_participants p')) return {rows:[{user_id:cashier}]};
      if(sql.includes('FROM business_members bm')||sql.includes('pg_advisory')) return {rows:[]};
      if(sql.includes(' AS used')) return {rows:[{used:this.used}]};
      if(sql.includes('SELECT id FROM credit_print_sales WHERE')) return {rows:[{id:this.sale.id}]};
      if(sql.includes('FROM credit_print_sales s')) return {rows:[{...this.sale}]};
      if(sql.includes('SET state=$2')) this.sale.state=params[1];
      else if(sql.includes('SET pin_failures=$2')){
        this.edition.pin_failures=params[1];
        if(params[1]>=5) this.edition.locked_until=new Date(Date.now()+1800000);
      } else if(sql.includes('SET hold_id=')) Object.assign(this.sale,{hold_id:params[1],expires_at:params[2],hold_status:'active',hold_expires_at:params[2]});
      else if(sql.includes("SET state='paid'")) Object.assign(this.sale,{state:'paid',purchase_id:params[1]});
      else if(sql.includes("SET state='refunded'")) Object.assign(this.sale,{state:'refunded',refund_id:params[1]});
      else if(!sql.includes('SET last_used_at') && !sql.includes('SET pin_failures=0')) throw Error(sql);
      return {rows:[{...this.sale}]};
    }
  };
}

scenario('paired device readiness recomputes current merchant eligibility without selecting or writing any sale',async db=>{
  const original=db.query.bind(db);const statements=[];
  db.query=async(sql,params)=>{statements.push(sql);return original(sql,params);};
  expect(await sales.padReadiness(db,terminal)).toEqual({terminal:'t1',paired:true,currencyCode:'HTG',reservationConfigured:true});
  expect(statements.every(sql=>!sql.includes('credit_print_sales')&&!/^(INSERT|UPDATE|DELETE)\b/i.test(sql.trim()))).toBe(true);
  expect(db.posts).toHaveLength(0);expect(db.audit).toHaveLength(0);
  db.query=async(sql,params)=>sql.includes('FROM credit_participants p')?{rows:[]}:original(sql,params);
  await refuses(()=>sales.padReadiness(db,terminal),'merchant');
});
scenario('an authenticated scan discloses just a portrait and masked details, never approval',async db=>{
  db.sale.state='photo';
  const token=rules.signEdition(db.edition);
  const shown=await sales.scan(db,cashier,{...input,token});
  check(shown.photo==='portrait' && shown.last4==='9900' && db.audit[0]==='portrait_viewed');
  check(!shown.pin && !shown.token && !shown.customer_id && !shown.handover);
  await refuses(()=>sales.approve(db,buyer,input),'stage');
  const mismatch=await sales.decide(db,cashier,{...input,action:'mismatch'});
  check(mismatch.state==='mismatch');
  await refuses(()=>sales.approve(db,buyer,input),'stage');
  check(!db.posts.length);
});
scenario('only the holder or bound pad can approve unchanged terms after a match',async db=>{
  db.sale.state='photo';
  await sales.decide(db,cashier,{...input,action:'match'});
  await refuses(()=>sales.approve(db,cashier,input),'holder');
  await refuses(()=>sales.approve(db,null,input,{...terminal,id:'other'}),'terminal');
  for(const change of [{amountMinor:9},{currencyCode:'USD'},{editionId:id(9)},{merchant:'Other'}])
    await refuses(()=>sales.approve(db,buyer,{...input,...change}),'changed');
  check(!db.posts.length);
  const paid=await sales.approve(db,buyer,input);
  check(paid.state==='paid' && paid.transactionId==='9');
  check((await sales.approve(db,buyer,input)).transactionId==='9' && db.posts.length===1);
  check(db.limits[0].currencyCode==='HTG' && db.posts[0].metadata.cardId===db.card.id);
  const refund={...input,reason:'Return'};
  await refuses(()=>sales.refund(db,buyer,refund),'terminal');
  check((await sales.refund(db,cashier,refund)).state==='refunded');
  check((await sales.refund(db,cashier,refund)).refundId==='10' && db.refunds===1);
});
scenario('five refused attempts lock the whole edition and never touch the ledger',async db=>{
  for(let i=0;i<5;i++) check((await sales.approve(db,buyer,{...input,pin:'999999'})).refused);
  await refuses(()=>sales.approve(db,null,input,terminal),'locked');
  check(db.edition.pin_failures===5 && db.audit[4]==='locked' && db.posts.length===0);
});
scenario('expired, retired, wrong-purpose and cross-currency references fail closed',async db=>{
  await refuses(()=>rules.decodeEdition(JSON.stringify({purpose:'identity'})),'card');
  await refuses(()=>rules.canSpend(db.edition,{...db.edition,ref:db.edition.id,version:1}),'card');
  db.currency='USD';
  await refuses(()=>sales.approve(db,buyer,input),'currency');
  db.edition.state='retired';
  await refuses(()=>sales.approve(db,buyer,input),'card');
  db.sale.expires_at=new Date(0);
  await refuses(()=>sales.approve(db,buyer,input),'stage');
  check(rules.receipt(db.sale).state==='expired' && !db.posts.length);
});
scenario('a capped reservation is bound to the exact ticket and collected once',async db=>{
  db.used=4999;
  await refuses(()=>sales.approve(db,null,input,terminal,'reserve'),'reserve_limit');
  db.used=0;
  const reserved=await sales.approve(db,null,input,terminal,'reserve');
  check(reserved.state==='reserved' && db.holds===1 && !db.posts.length);
  const retry=await sales.approve(db,null,input,terminal,'reserve');
  check(retry.ticket===reserved.ticket && db.holds===1);
  await refuses(()=>sales.approve(db,buyer,input),'reservation');
  const wrong={...reserved,ticket:JSON.stringify({...JSON.parse(reserved.ticket),amount:1})};
  await refuses(()=>sales.approve(db,null,wrong,terminal,'capture'),'reservation');
  check((await sales.approve(db,null,reserved,terminal,'capture')).state==='paid');
  await sales.approve(db,null,reserved,terminal,'capture');
  check(db.posts.length===1 && db.posts[0].holdId==='7' && db.posts[0].actorType==='system' && db.posts[0].actorUserId===null);
});
scenario('cancellation releases the hold and stops a later sync',async db=>{
  const reserved=await sales.approve(db,null,input,terminal,'reserve');
  await sales.decide(db,buyer,{id:input.id,action:'cancel'});
  await refuses(()=>sales.approve(db,null,reserved,terminal,'capture'),'stage');
  check(db.releases===1 && db.posts.length===0);
});
scenario('receipt recovery is limited to the buyer and assigned merchant',async db=>{
  check((await sales.lookup(db,buyer,input)).found.mine);
  check(!(await sales.lookup(db,cashier,input)).found.mine);
  await refuses(()=>sales.lookup(db,id(7),input),'terminal');
  db.sale.state='photo';
  await refuses(()=>sales.lookup(db,buyer,input),'sale');
});
scenario('invalid amounts and wrong participant do not post',async db=>{
  for(const n of [0,-10,1.1,'2',NaN,2147483648]) await refuses(()=>rules.amount(n,'HTG'),'amount');
  await refuses(()=>rules.amount(1,'EUR'),'amount');
  db.sale.participant_id=id(9);
  await refuses(()=>sales.approve(db,buyer,input),'terminal');
  check(db.posts.length===0);
});

scenario('pad setup and authorization reflect the configured currency and per-sale cap',async db=>{
  const wrong={...terminal,reserve:{USD:{ticket:1000,day:5000}}};
  check(!(await sales.padReadiness(db,wrong)).reservationConfigured);
  check(!(await sales.padReview(db,wrong,input.id)).reserveAvailable);
  check((await sales.padReview(db,terminal,input.id)).reserveAvailable);
  db.sale.amount_minor=1001;
  check(!(await sales.padReview(db,terminal,input.id)).reserveAvailable);
  check(!db.holds && !db.posts.length);
});
scenario('a receipt missing its canonical journal cannot authorize a terminal refund',async db=>{
  const paid=await sales.approve(db,buyer,input);
  db.missingJournal=true;
  await refuses(()=>sales.refund(db,cashier,{...paid,reason:'Return'}),'journal');
  check(!db.refunds && db.posts.length===1);
});

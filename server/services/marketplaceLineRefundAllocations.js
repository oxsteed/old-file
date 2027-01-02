'use strict';

const AppError=require('../utils/appError');
const {loadOperationalPolicy}=require('../pricing/operationalPolicies');
const fail=(code='return_refund_allocation_unverified')=>{throw new AppError('Original Marketplace return allocations cannot be verified',409,code);};
function minor(value){const n=Number(value);if(value==null||!Number.isSafeInteger(n)||n<0)fail();return n;}
const sum=(rows,key)=>rows.reduce((total,row)=>{const out=total+minor(row[key]);if(!Number.isSafeInteger(out))fail();return out;},0);
const floor=(a,b,c)=>c===0?0:Number(BigInt(a)*BigInt(b)/BigInt(c));
// Exact largest remainder. Ties use the stable caller's order (stored line
// ID); no floating-point partial cents and no arbitrary spreading of excess.
function allocate(total,weights){
 total=minor(total);weights=weights.map(minor);
 const denominator=weights.reduce((a,b)=>a+b,0);
 if(!Number.isSafeInteger(denominator))fail();
 if(!denominator){if(total)fail();return weights.map(()=>0);}
 const d=BigInt(denominator);
 const shares=weights.map((w,i)=>({i,n:floor(total,w,denominator),r:(BigInt(total)*BigInt(w))%d}));
 let remaining=total-shares.reduce((a,x)=>a+x.n,0);
 for(const s of [...shares].sort((a,b)=>a.r===b.r?a.i-b.i:a.r>b.r?-1:1)){if(!remaining)break;s.n++;remaining--;}
 if(remaining)fail();
 return shares.map(s=>s.n);
}
function allocateCapped(total,capacities){
 if(total>capacities.reduce((a,b)=>a+b,0))fail();
 return allocate(total,capacities);
}
function planLineBasis(order,children,items){
 const gross=minor(order.subtotal_cents),tax=minor(order.tax_cents),freight=minor(order.shipping_cents),discount=minor(order.discount_cents);
 const bonus=minor(order.bonus_paid_minor??0),credit=minor(order.credit_paid_minor??0);
 if(order.currency_code!=='USD'||order.hub_marketplace_order_id||!items.length||!children.length
  ||minor(order.total_cents)!==gross+tax+freight-discount)fail();
 const fields=['subtotal_cents','tax_cents','shipping_cents','discount_cents','total_cents'];
 for(const key of fields)if(sum(children,key)!==minor(order[key]))fail();
 if(sum(children,'bonus_paid_minor')!==bonus||sum(children,'credit_paid_minor')!==credit||sum(children,'manual_paid_minor')!==0)fail();
 const snapshot=order.tax_snapshot;
 if(!snapshot||snapshot.collectible!==true||snapshot.isEstimate||snapshot.kind!=='us_sales_tax'||snapshot.destinationCountry!=='US'
   ||snapshot.hasDigital===true||minor(snapshot.taxCents)!==tax||minor(snapshot.grossSubtotalCents)!==gross
   ||minor(snapshot.promoDiscountCents)!==discount||minor(snapshot.bonusPaidMinor)!==bonus||minor(snapshot.creditPaidMinor)!==credit
   ||snapshot.tenderReducesTaxBase!==false||!Array.isArray(snapshot.lineBasesCents)||snapshot.lineBasesCents.length!==items.length)fail();
 // Checkout iterates lineItems sequentially and inserts IDs in that order;
 // the separately persisted tax quote uses the same array. No historical
 // reconstruction: this is performed during the original checkout txn.
 const indexed=items.map((i,idx)=>{
   const q=minor(i.quantity),u=minor(i.unit_price_cents),g=minor(i.total_price_cents);
   if(!q||!Number.isSafeInteger(q*u)||q*u!==g||i.is_digital===true)fail();
   const base=minor(snapshot.lineBasesCents[idx]);
   if(base>g)fail();
   return {...i,gross_minor:g,quantity:q,taxBase:base};
 });
 if(sum(indexed,'gross_minor')!==gross||sum(indexed,'taxBase')!==minor(snapshot.taxableBaseCents))fail();
 const output=[];
 for(const child of children){
  const lines=indexed.filter(i=>String(i.suborder_id)===String(child.id));
  if(!lines.length||sum(lines,'gross_minor')!==minor(child.subtotal_cents))fail();
  const weights=lines.map(i=>i.gross_minor);
  let discounts;
  if(discount&&snapshot.promoFundedBy!=='platform'){
   // Seller-funded tax bases already contain exact discounted line amounts.
   discounts=lines.map(i=>i.gross_minor-i.taxBase);
   if(discounts.reduce((a,b)=>a+b,0)!==minor(child.discount_cents))fail();
  } else {
   if(lines.some(i=>i.taxBase!==i.gross_minor))fail();
   discounts=allocateCapped(minor(child.discount_cents),weights);
  }
  const taxes=allocate(minor(child.tax_cents),lines.map(i=>i.taxBase));
  const shipping=allocate(minor(child.shipping_cents),weights);
  const totals=lines.map((l,i)=>l.gross_minor-discounts[i]+taxes[i]+shipping[i]);
  if(totals.reduce((a,b)=>a+b,0)!==minor(child.total_cents))fail();
  const bonuses=allocateCapped(minor(child.bonus_paid_minor),totals);
  const credits=allocateCapped(minor(child.credit_paid_minor),totals.map((t,i)=>t-bonuses[i]));
  lines.forEach((l,i)=>output.push({order_item_id:l.id,order_id:order.id,suborder_id:child.id,quantity:l.quantity,gross_minor:l.gross_minor,
    discount_minor:discounts[i],tax_minor:taxes[i],freight_minor:shipping[i],cash_minor:totals[i]-bonuses[i]-credits[i],bonus_minor:bonuses[i],credit_minor:credits[i]}));
 }
 if(output.length!==items.length||sum(output,'cash_minor')!==minor(order.total_cents)-bonus-credit)fail();
 return output;
}

async function pinOrderLineRefundAllocations(client,orderId){
 const policy=await loadOperationalPolicy(client,'retail_return_allocation');
 if(policy.source!=='reviewed'||policy.values.enabled!==1)return null;
 if(policy.values.refund_original_freight!==1||minor(policy.version)===0)fail();
 const {rows:[order]}=await client.query('SELECT * FROM marketplace_orders WHERE id=$1 FOR UPDATE',[orderId]);
 if(!order||order.status!=='pending')fail();
 // This reviewed policy is US physical retail; other workflows are not
 // accidentally given a new tender/return contract.
 if(order.hub_marketplace_order_id||order.tax_snapshot?.kind!=='us_sales_tax'||order.tax_snapshot?.hasDigital===true)return null;
 const {rows:children}=await client.query('SELECT * FROM marketplace_suborders WHERE order_id=$1 ORDER BY id',[orderId]);
 const {rows:items}=await client.query(`SELECT i.*,p.is_digital FROM marketplace_order_items i JOIN marketplace_products p ON p.id=i.product_id WHERE i.order_id=$1 ORDER BY i.id`,[orderId]);
 const lines=planLineBasis(order,children,items);
 await client.query(`INSERT INTO marketplace_return_allocation_orders(order_id,policy_revision,refund_original_freight) VALUES($1,$2,true)`,[orderId,policy.version]);
 for(const l of lines)await client.query(`INSERT INTO marketplace_order_item_refund_basis(order_item_id,order_id,suborder_id,quantity,gross_minor,discount_minor,tax_minor,freight_minor,cash_minor,bonus_minor,credit_minor)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[l.order_item_id,l.order_id,l.suborder_id,l.quantity,l.gross_minor,l.discount_minor,l.tax_minor,l.freight_minor,l.cash_minor,l.bonus_minor,l.credit_minor]);
 return {policyVersion:policy.version,refundOriginalFreight:true};
}

function prefix(b,n){
 const q=minor(b.quantity);n=minor(n);
 if(!q||n>q)fail();
 const gross=minor(b.gross_minor),discount=minor(b.discount_minor),tax=minor(b.tax_minor),freight=minor(b.freight_minor);
 const bonus=minor(b.bonus_minor),credit=minor(b.credit_minor),cash=minor(b.cash_minor);
 if(gross%q!==0||discount>gross)fail();
 const v=gross-discount+tax+freight;
 if(v!==bonus+credit+cash)fail();
 const g=floor(gross,n,q),d=floor(discount,n,q),t=floor(tax,n,q),f=floor(freight,n,q),total=g-d+t+f;
 const bn=floor(bonus,total,v),cr=floor(credit,total-bn,v-bonus);
 return {grossMinor:g,discountMinor:d,taxMinor:t,freightMinor:f,bonusMinor:bn,creditMinor:cr,cashMinor:total-bn-cr,amountMinor:total};
}
function unitSlice(b,start,quantity){
 const a=prefix(b,start),z=prefix(b,minor(start)+minor(quantity)),out={};
 for(const key of Object.keys(a)){out[key]=z[key]-a[key];if(out[key]<0)fail();}
 return {...out,quantity:minor(quantity),allocationStart:minor(start),orderItemId:String(b.order_item_id)};
}
async function getExactReturnPlan(client,{order,suborder,returnId,lines,excludeRefundId=null}){
 const {rows:[policy]}=await client.query('SELECT * FROM marketplace_return_allocation_orders WHERE order_id=$1',[order.id]);
 if(!policy)return null;
 if(policy.refund_original_freight!==true||!minor(policy.policy_revision))fail();
 // No guessing where prior goodwill, external refunds or legacy unallocated
 // money went. Other exact physical returns remain independently refundable.
 const {rows:[evidence]}=await client.query(`SELECT
  NOT EXISTS(SELECT 1 FROM marketplace_transaction_refunds r LEFT JOIN marketplace_return_refund_links l ON l.refund_id=r.id
    WHERE r.order_id=$1 AND r.status IN ('pending','succeeded') AND l.refund_id IS NULL AND ($2::bigint IS NULL OR r.id<>$2 OR r.status='succeeded')) AS all_linked,
  COALESCE((SELECT SUM(amount_cents) FROM marketplace_transaction_refunds WHERE order_id=$1 AND status='succeeded'),0)::bigint AS linked_cash,
  COALESCE((SELECT SUM(refunded_amount_cents) FROM marketplace_transactions WHERE order_id=$1),0)::bigint AS observed_cash`,[order.id,excludeRefundId]);
 if(!evidence?.all_linked||minor(evidence.linked_cash)!==minor(evidence.observed_cash))fail('return_refund_prior_unallocated');
 const {rows:basis}=await client.query(`SELECT b.*,
   COALESCE((SELECT SUM(a.quantity) FROM marketplace_refund_item_allocations a JOIN marketplace_transaction_refunds r ON r.id=a.refund_id
    WHERE a.order_item_id=b.order_item_id AND r.status IN ('pending','succeeded','failed') AND ($3::bigint IS NULL OR r.id<>$3)),0)::int AS prior_quantity
  FROM marketplace_order_item_refund_basis b WHERE order_id=$1 AND suborder_id=$2 ORDER BY order_item_id`,[order.id,suborder.id,excludeRefundId]);
 const lookup=new Map(basis.map(b=>[String(b.order_item_id),b]));
 const allocations=lines.map(l=>{
  const b=lookup.get(String(l.order_item_id));if(!b)fail();
  return unitSlice(b,minor(b.prior_quantity),minor(l.quantity));
 });
 const totalApprovalCents=sum(allocations,'amountMinor');
 if(!totalApprovalCents)fail('return_refund_zero_value');
 return {orderId:String(order.id),returnId,suborderId:String(suborder.id),cashAmountCents:sum(allocations,'cashMinor'),bonusShareMinor:sum(allocations,'bonusMinor'),creditShareMinor:sum(allocations,'creditMinor'),totalApprovalCents,
  policyVersion:minor(policy.policy_revision),lines:allocations};
}
async function exactSettledTargets(client,orderId,{includeRefundId=null}={}){
 const {rows:[p]}=await client.query('SELECT policy_revision FROM marketplace_return_allocation_orders WHERE order_id=$1',[orderId]);
 if(!p)return null;
 const {rows:links}=await client.query(`SELECT l.*,r.status FROM marketplace_return_refund_links l JOIN marketplace_transaction_refunds r ON r.id=l.refund_id
   WHERE l.order_id=$1 AND (r.status='succeeded' OR r.id=$2::bigint) ORDER BY l.refund_id`,[orderId,includeRefundId]);
 const {rows:[unlinked]}=await client.query(`SELECT EXISTS(SELECT 1 FROM marketplace_transaction_refunds r LEFT JOIN marketplace_return_refund_links l ON l.refund_id=r.id
  WHERE r.order_id=$1 AND r.status='succeeded' AND l.refund_id IS NULL) AS found`,[orderId]);
 const creditBySuborder={};
 for(const l of links){const key=String(l.suborder_id);creditBySuborder[key]=(creditBySuborder[key]||0)+minor(l.credit_minor);}
 const {rows:parts}=await client.query(`SELECT a.* FROM marketplace_refund_item_allocations a JOIN marketplace_transaction_refunds r ON r.id=a.refund_id
   WHERE r.order_id=$1 AND (r.status='succeeded' OR r.id=$2::bigint)`,[orderId,includeRefundId]);
 if(links.length&&parts.some(a=>a.allocation_start==null))fail('return_refund_prior_unallocated');
 const cash=sum(links,'cash_minor'),bonus=sum(links,'bonus_minor'),credit=sum(links,'credit_minor');
 if(sum(parts,'buyer_portion_minor')!==cash+bonus+credit)fail('return_refund_allocation_unverified');
 return {count:links.length,unlinked:unlinked?.found===true,cash,bonus,credit,creditBySuborder,
  discount:sum(parts,'discount_minor'),gross:sum(parts,'gross_merchandise_minor'),tax:sum(parts,'tax_minor'),freight:sum(parts,'freight_minor')};
}
module.exports={allocate,planLineBasis,pinOrderLineRefundAllocations,unitSlice,getExactReturnPlan,exactSettledTargets};

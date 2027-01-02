'use strict';
const {allocate,planLineBasis,unitSlice}=require('../services/marketplaceLineRefundAllocations');
function fixture(){
 const order={id:1,currency_code:'USD',subtotal_cents:700,tax_cents:53,shipping_cents:17,discount_cents:31,total_cents:739,bonus_paid_minor:137,credit_paid_minor:243,
 tax_snapshot:{kind:'us_sales_tax',destinationCountry:'US',collectible:true,hasDigital:false,tenderReducesTaxBase:false,taxCents:53,grossSubtotalCents:700,promoDiscountCents:31,promoFundedBy:'platform',taxableBaseCents:700,bonusPaidMinor:137,creditPaidMinor:243,lineBasesCents:[300,400]}};
 const children=[{id:11,subtotal_cents:300,tax_cents:23,shipping_cents:7,discount_cents:13,total_cents:317,bonus_paid_minor:59,credit_paid_minor:103,manual_paid_minor:0},
 {id:12,subtotal_cents:400,tax_cents:30,shipping_cents:10,discount_cents:18,total_cents:422,bonus_paid_minor:78,credit_paid_minor:140,manual_paid_minor:0}];
 const items=[{id:91,suborder_id:11,quantity:3,unit_price_cents:100,total_price_cents:300},{id:92,suborder_id:12,quantity:2,unit_price_cents:200,total_price_cents:400}];
 return {order,children,items};
}
test('largest remainder conserves integer cents and stable ties',()=>expect(allocate(7,[1,1,1])).toEqual([3,2,2]));
test('distinct physical seller and tender allocations exactly reconcile all components',()=>{
 const {order,children,items}=fixture();const lines=planLineBasis(order,children,items);
 expect(lines.map(x=>[x.suborder_id,x.cash_minor,x.bonus_minor,x.credit_minor])).toEqual([[11,155,59,103],[12,204,78,140]]);
 const parts=[0,1,2].map(n=>unitSlice(lines[0],n,1));
 for(const key of ['grossMinor','discountMinor','taxMinor','freightMinor','bonusMinor','creditMinor','cashMinor','amountMinor']){
 expect(parts.reduce((a,x)=>a+x[key],0)).toBe(unitSlice(lines[0],0,3)[key]);
 }
 expect(parts.every(x=>x.amountMinor===x.cashMinor+x.bonusMinor+x.creditMinor)).toBe(true);
 expect(()=>unitSlice(lines[0],2,2)).toThrow();
});
test('full wallet-only original line yields zero cash without false card refund',()=>{
 const b={order_item_id:91,quantity:3,gross_minor:300,discount_minor:13,tax_minor:23,freight_minor:7,cash_minor:0,bonus_minor:100,credit_minor:217};
 expect(unitSlice(b,1,1).cashMinor).toBe(0);
 expect(unitSlice(b,0,3)).toMatchObject({amountMinor:317,creditMinor:217,bonusMinor:100,cashMinor:0});
});
test('legacy, uncollectible and non-reconciling evidence fail closed',()=>{
 const f=fixture();expect(()=>planLineBasis({...f.order,tax_snapshot:null},f.children,f.items)).toThrow();
 expect(()=>planLineBasis({...f.order,total_cents:738},f.children,f.items)).toThrow();
 expect(()=>planLineBasis(f.order,[{...f.children[0],credit_paid_minor:104},f.children[1]],f.items)).toThrow();
});

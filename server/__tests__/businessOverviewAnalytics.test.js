'use strict';
const {METRICS}=require('../analytics/metricsRegistry');
const {CONTRACT,OVERVIEW_SQL,businessOverviewAnalytics}=require('../analytics/businessOverviewAnalytics');
const rows=[{currency_code:'HTG',accounts:['HTG','USD'],monthly:Array.from({length:6},(_,i)=>({month:'2026-0'+(i+1),revenue:i===5?'90071992547409.93':'0'})),ytd_revenue:'90071992547410.03',outstanding:'3.10',overdue:'2.20',sent_count:1,overdue_count:1}];
test('overview uses one currency and full calendar YTD; no owner attribution or currencyless expense aggregation',async()=>{
 const db={query:jest.fn().mockResolvedValue({rows})};
 const out=await businessOverviewAnalytics(db,{businessId:7,ownerId:'private-owner',isPrimary:true,currencyCode:'HTG'});
 expect(db.query).toHaveBeenCalledWith(OVERVIEW_SQL,[7,'HTG']);
 expect(OVERVIEW_SQL).toContain("date_trunc('year', CURRENT_DATE)");
 expect(OVERVIEW_SQL).toContain('LEAST(b.year_start');
 expect(OVERVIEW_SQL).toContain('UPPER(i.currency_code)=s.currency');
 expect(OVERVIEW_SQL).not.toMatch(/payee_id|FROM expenses/);
 expect(out).toMatchObject({contract:CONTRACT,basis:'paid_invoice_gross_only',currency_code:'HTG',mtd:{revenue:'90071992547409.93',expenses:null,profit:null},ytd:{revenue:'90071992547410.03'},jobs:{completed_6m:null},invoices:{outstanding_total:'3.10'}});
 expect(METRICS.business_invoice_revenue.dimensions).toContain('currency');
});
test('unavailable query rejects rather than creating zero KPI',async()=>{
 await expect(businessOverviewAnalytics({query:jest.fn().mockRejectedValue(Error('offline'))},{businessId:1})).rejects.toThrow('offline');
});
test('no currency evidence displays unavailable monetary amounts, not inferred USD',async()=>{
 let row={...rows[0],currency_code:null,accounts:[]};
 const out=await businessOverviewAnalytics({query:jest.fn().mockResolvedValue({rows:[row]})},{businessId:2});
 expect(out.mtd.revenue).toBeNull();expect(out.invoices.outstanding_total).toBeNull();
});
test('unsupported currency rejected before query',async()=>{
 const db={query:jest.fn()};await expect(businessOverviewAnalytics(db,{businessId:1,currencyCode:'BAD'})).rejects.toMatchObject({code:'invalid_currency'});expect(db.query).not.toHaveBeenCalled();
});

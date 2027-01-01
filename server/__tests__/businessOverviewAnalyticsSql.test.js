'use strict';
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const pglite=process.env.BUSINESS_OVERVIEW_PGLITE_MODULE;
(pglite?test:test.skip)('actual PostgreSQL engine: selected-currency business overview never mixes tenant/currency, preserves exact decimals and partial balance',()=>{
 const script = [
   "const assert=require('node:assert/strict');",
   "const {PGlite}=require(process.env.BUSINESS_OVERVIEW_PGLITE_MODULE);",
   "const {businessOverviewAnalytics}=require('./analytics/businessOverviewAnalytics');",
   "(async()=>{const db=new PGlite();try{",
   "await db.exec(\"CREATE TABLE business_invoices(business_id int,currency_code text,total numeric,amount_paid numeric,status text,paid_at timestamptz); INSERT INTO business_invoices VALUES (7,'USD',12.34,12.34,'paid',CURRENT_DATE),(7,'HTG',90071992547409.93,90071992547409.93,'paid',CURRENT_DATE),(7,'HTG',200,50,'partial',NULL),(8,'HTG',9999,9999,'paid',CURRENT_DATE),(7,'HTG',0.01,0.01,'paid',date_trunc('year',CURRENT_DATE));\");",
   "const out=await businessOverviewAnalytics(db,{businessId:7,currencyCode:'HTG'});",
   "assert.equal(out.ytd.revenue,'90071992547409.94');assert.equal(out.invoices.outstanding_total,'150');",
   "assert.equal(out.jobs.completed_6m,null);assert.equal(out.mtd.profit,null);",
   "assert.equal((await businessOverviewAnalytics(db,{businessId:7,currencyCode:'USD'})).mtd.revenue,'12.34');",
   "}finally{await db.close();}})().catch(e=>{console.error(e);process.exitCode=1});"
 ].join('\n');
 expect(()=>execFileSync(process.execPath,['-e',script],{cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:50000})).not.toThrow();
},60000);

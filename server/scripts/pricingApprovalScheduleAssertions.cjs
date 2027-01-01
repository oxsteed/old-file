'use strict';
const assert=require('node:assert/strict');
const service=require('../pricing/pricingService');
const registry=require('../pricing/pricingRegistry');
// Shared native CI and isolated PostgreSQL rehearsal. Uses only disposable
// synthetic channel evidence, not a production registry.
async function verifyApprovalSchedule(db,actor,reviewer){
 const q=async(sql,params)=>(await db.query(sql,params)).rows;
 const first=await service.createDraft(db,{channel:'food',changes:{rateBps:135},createdBy:actor});
 // Simulate a draft that was created yesterday, after the initial book was
 // published: no waiting and no wall-clock override of production service.
 await q("UPDATE pricing_rules SET effective_from=clock_timestamp()-interval '1 hour',created_at=clock_timestamp()-interval '1 hour' WHERE id=$1",[first.id]);
 await q("UPDATE pricing_rules SET updated_at=clock_timestamp()-interval '2 hours',created_at=clock_timestamp()-interval '2 hours' WHERE channel='food' AND status='active'");
 const before=(await q('SELECT clock_timestamp() AS at'))[0].at;
 await assert.rejects(service.approveDraft(db,{ruleId:first.id,approvedBy:actor}),{code:'pricing_two_admin_required'});
 const approved=await service.approveDraft(db,{ruleId:first.id,approvedBy:reviewer});
 assert.ok(new Date(approved.effectiveFrom)>=new Date(before),'no backdated approval');
 const after=(await q('SELECT clock_timestamp() AS at'))[0].at;
 assert.ok(new Date(approved.effectiveFrom)<=new Date(after));
 const intervals=await q("SELECT effective_from::text AS from,effective_to::text AS until,rate_bps FROM pricing_rules WHERE channel='food' AND status IN ('active','superseded') ORDER BY effective_from");
 assert.equal(intervals.length,2);assert.equal(intervals[0].until,intervals[1].from);
 assert.equal(intervals[0].rate_bps,0);assert.equal(intervals[1].rate_bps,135);
 const atPast=new Date(new Date(before).getTime()-10).toISOString();
 assert.equal(registry.findRule(await service.loadRules(db),{channel:'food',at:atPast}).rateBps,0);
 // Two drafts based on the same current book. Newer published first;
 // stale lower-version approval must leave historical and live records exact.
 const stale=await service.createDraft(db,{channel:'retail',changes:{rateBps:50},createdBy:actor});
 const newest=await service.createDraft(db,{channel:'retail',changes:{rateBps:80},createdBy:actor});
 await service.approveDraft(db,{ruleId:newest.id,approvedBy:reviewer});
 const stable=await q("SELECT * FROM pricing_rules WHERE channel='retail' ORDER BY id");
 await assert.rejects(service.approveDraft(db,{ruleId:stale.id,approvedBy:reviewer}),{code:'pricing_schedule_conflict'});
 assert.deepEqual(await q("SELECT * FROM pricing_rules WHERE channel='retail' ORDER BY id"),stable);
 // Future rate remains scheduled while the predecessor still quotes today.
 const future=(await q("SELECT (clock_timestamp()+interval '2 days') AS at"))[0].at;
 const scheduled=await service.createDraft(db,{channel:'delivery',changes:{rateBps:600},effectiveFrom:new Date(future).toISOString(),createdBy:actor});
 const overlaps=await service.createDraft(db,{channel:'delivery',changes:{rateBps:700},createdBy:actor});
 const oldRate=registry.findRule(await service.loadRules(db),{channel:'delivery'}).rateBps;
 const scheduledApproval=await service.approveDraft(db,{ruleId:scheduled.id,approvedBy:reviewer});
 assert.equal(new Date(scheduledApproval.effectiveFrom).toISOString(),new Date(future).toISOString());
 await service.loadRules(db,{status:'active'}); // admin list cannot truncate runtime cache
 assert.equal(registry.currentRule('delivery').rateBps,oldRate);
 const ordered=await q("SELECT * FROM pricing_rules WHERE channel='delivery' ORDER BY id");
 await assert.rejects(service.approveDraft(db,{ruleId:overlaps.id,approvedBy:reviewer}),{code:'pricing_schedule_conflict'});
 assert.deepEqual(await q("SELECT * FROM pricing_rules WHERE channel='delivery' ORDER BY id"),ordered);
 assert.equal(registry.findRule(await service.loadRules(db),{channel:'delivery',at:new Date(new Date(future).getTime()+1000).toISOString()}).rateBps,600);
 // A draft made while an already-approved future rate was pending may
 // outlive the scheduling window; it still inherited the old rate.
 const invoicePrior=await service.createDraft(db,{channel:'invoice',changes:{rateBps:400},effectiveFrom:new Date(future).toISOString(),createdBy:actor});
 await service.approveDraft(db,{ruleId:invoicePrior.id,approvedBy:reviewer});
 const invoiceStale=await service.createDraft(db,{channel:'invoice',changes:{rateBps:500},createdBy:actor});
 await q("UPDATE pricing_rules SET effective_from=clock_timestamp()-interval '10 seconds',updated_at=clock_timestamp()-interval '30 seconds' WHERE id=$1",[invoicePrior.id]);
 await q("UPDATE pricing_rules SET effective_from=clock_timestamp()-interval '1 day',effective_to=(SELECT effective_from FROM pricing_rules WHERE id=$1),updated_at=clock_timestamp()-interval '30 seconds' WHERE channel='invoice' AND status='superseded'",[invoicePrior.id]);
 await q("UPDATE pricing_rules SET created_at=clock_timestamp()-interval '20 seconds' WHERE id=$1",[invoiceStale.id]);
 await assert.rejects(service.approveDraft(db,{ruleId:invoiceStale.id,approvedBy:reviewer}),{code:'pricing_schedule_conflict'});
 await assert.rejects(service.createDraft(db,{channel:'job',changes:{rateBps:500,country:'HT',currency:'HTG'},createdBy:actor}),{code:'pricing_invalid_draft'});
 const planning=await service.createDraft(db,{channel:'food',changes:{rateBps:500,country:'HT',currency:'HTG'},createdBy:actor});
 const beforePlanning=await q("SELECT * FROM pricing_rules WHERE channel='food' ORDER BY id");
 await assert.rejects(service.approveDraft(db,{ruleId:planning.id,approvedBy:reviewer}),{code:'pricing_scope_charge_parity_pending'});
 assert.deepEqual(await q("SELECT * FROM pricing_rules WHERE channel='food' ORDER BY id"),beforePlanning);
 const preview=service.impactPreview({currentRules:await service.loadRules(db),draftRule:planning});
 assert.ok(preview.find(b=>b.channel==='food'&&b.country==='HT'&&b.currency==='HTG'));
}
module.exports={verifyApprovalSchedule};

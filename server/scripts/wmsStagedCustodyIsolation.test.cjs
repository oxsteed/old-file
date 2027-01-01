'use strict';
// Operational Hub explicitly promotes a reviewed subset of WMS/Dock. A table
// being mentioned in staged SQL (or a role file) is not approval for promotion.
// Keep the exact migration and runtime-reference fence; never infer an
// allowlist from whichever files or names happen to be in production today.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const registry=require('../security/dataClassificationRegistry.json');
const root=path.resolve(__dirname,'..');
const stage=path.join(root,'staging','wms');
const dockStage=path.join(root,'staging','dock-yard');
const files=fs.readdirSync(stage).filter(name=>/^(assembly|capacity|commerce|checkoutHold|checkout-hold|checkout-station|fundedOrder|legacyHandoffSimulation|synthetic-checkout|synthetic-station|synthetic-funding|synthetic-assembly|synthetic-commerce)/.test(name));
function tables(dir,names,prefix){
  const found=new Set();
  const pattern=new RegExp('\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?('+prefix+'_[a-z_]+)','gi');
  for(const file of names.filter(x=>x.endsWith('.sql'))){
    for(const match of fs.readFileSync(path.join(dir,file),'utf8').matchAll(pattern))found.add(match[1]);
  }
  return found;
}
const stagedTables=new Set([...tables(stage,files,'wms'),...tables(dockStage,fs.readdirSync(dockStage),'dock')]);
const promotions={
  '20261231193010_hub_capacity.sql':'wms_capacity_resources wms_capacity_entitlements wms_capacity_operator_grants wms_capacity_reservations wms_capacity_rate_terms',
  '20261231193011_hub_assembly_plan.sql':'wms_assembly_grants wms_assembly_bom_drafts wms_assembly_bom_components wms_assembly_bom_checks wms_assembly_bom_approvals wms_assembly_plans wms_assembly_plan_inputs wms_assembly_plan_seals',
  '20261231193012_hub_assembly_issue.sql':'wms_assembly_issues wms_assembly_issue_seals',
  '20261231193013_hub_assembly_output.sql':'wms_assembly_outputs',
  '20261231193014_hub_assembly_quality.sql':'wms_assembly_quality_reviews wms_assembly_quality_checks wms_assembly_quality_seals wms_assembly_quality_releases',
  '20261231193015_hub_dock_schedule_gate.sql':'dock_grants dock_facility_plan_grants dock_invitations dock_commands dock_facilities dock_plans dock_hours dock_doors dock_resources dock_templates dock_blackouts dock_events dock_active dock_gate_grants dock_arrivals',
  '20261231193016_hub_dock_operations_yard.sql':'dock_operational_events dock_door_claims dock_yard_spots dock_yard_events dock_yard_claims',
  '20261231193020_hub_wms_commerce_prerequisites.sql':'wms_commerce_grants wms_commerce_bindings wms_commerce_offers wms_commerce_hold_grants wms_commerce_order_holds',
};
const promoted=new Set(Object.values(promotions).flatMap(s=>s.split(' ')));
// Per-file, per-symbol references only. The two unpromoted driver-table
// classification *rules* and the existing unmounted driver service are
// explicitly grandfathered. No actual live registry/migration/route entry
// for them is allowed. Checkout simulation and scorecard remain isolated.
const reviewedReferences={
  // Scoped legacy catalog reads only: recognize immutable binding, project
  // released active listings, and reject secondary writes before mutation.
  "controllers/businessProductsController.js": "wms_commerce_bindings",
  "migrations/20261231193010_hub_capacity.sql": "capacity-rate-terms capacity-reservations wms_capacity_entitlements wms_capacity_operator_grants wms_capacity_rate_terms wms_capacity_reservations wms_capacity_resources",
  "migrations/20261231193011_hub_assembly_plan.sql": "assembly-bom assembly-plan wms_assembly_bom_approvals wms_assembly_bom_checks wms_assembly_bom_components wms_assembly_bom_drafts wms_assembly_grants wms_assembly_plan_inputs wms_assembly_plan_seals wms_assembly_plans wms_capacity_entitlements wms_capacity_reservations wms_capacity_resources",
  "migrations/20261231193012_hub_assembly_issue.sql": "assembly-issue wms_assembly_bom_approvals wms_assembly_bom_drafts wms_assembly_grants wms_assembly_issue_seals wms_assembly_issues wms_assembly_plan_inputs wms_assembly_plan_seals wms_assembly_plans wms_capacity_entitlements wms_capacity_reservations wms_capacity_resources",
  "migrations/20261231193013_hub_assembly_output.sql": "assembly-output wms_assembly_bom_drafts wms_assembly_grants wms_assembly_issue_seals wms_assembly_outputs wms_assembly_plan_inputs wms_assembly_plans wms_capacity_entitlements wms_capacity_reservations wms_capacity_resources",
  "migrations/20261231193014_hub_assembly_quality.sql": "assembly-quality-release wms_assembly_bom_checks wms_assembly_grants wms_assembly_issues wms_assembly_outputs wms_assembly_plans wms_assembly_quality_checks wms_assembly_quality_releases wms_assembly_quality_reviews wms_assembly_quality_seals",
  "migrations/20261231193015_hub_dock_schedule_gate.sql": "dock_active dock_arrivals dock_blackouts dock_commands dock_doors dock_events dock_facilities dock_facility_plan_grants dock_gate_grants dock_grants dock_hours dock_invitations dock_plans dock_resources dock_templates staging/dock-yard/gate.sql staging/dock-yard/scheduling.sql",
  "migrations/20261231193016_hub_dock_operations_yard.sql": "dock_arrivals dock_door_claims dock_doors dock_events dock_facilities dock_gate_grants dock_grants dock_operational_events dock_yard_claims dock_yard_events dock_yard_spots staging/dock-yard/operations.sql staging/dock-yard/yard-staging.sql",
  "migrations/20261231193017_hub_operations_authority.sql": "dock_arrivals wms_assembly_bom_checks wms_assembly_plans wms_capacity_reservations",
  "migrations/20261231193018_hub_capacity_role_guards.sql": "wms_capacity_entitlements wms_capacity_operator_grants wms_capacity_reservations wms_capacity_resources",
  "migrations/20261231193019_hub_dock_scope.sql": "dock_grants",
  "migrations/20261231193020_hub_wms_commerce_prerequisites.sql": "wms_assembly_outputs wms_assembly_quality_releases wms_commerce_bindings wms_commerce_grants wms_commerce_hold_grants wms_commerce_offers wms_commerce_order_holds",
  "migrations/20261231193021_hub_marketplace_station_orders.sql": "wms_assembly_plans wms_commerce_bindings wms_commerce_offers",
  "migrations/20261231193030_hub_financial_links.sql": "wms_capacity_reservations",
  "migrations/20261231193040_hub_material_procurement.sql": "wms_commerce_offers",
  "migrations/20261231193041_hub_dock_operator_board.sql": "dock_active dock_arrivals dock_blackouts dock_doors dock_events dock_gate_grants dock_grants dock_hours dock_plans dock_resources dock_templates dock_yard_spots",
  "migrations/20261231193042_hub_receiving_dock_guard.sql": "dock_active dock_arrivals dock_operational_events dock_yard_claims",
  "migrations/20261231193043_hub_commerce_role_guard.sql": "wms_commerce_bindings wms_commerce_hold_grants wms_commerce_order_holds",
  "migrations/20261231194011_hub_meter_capacity_policy.sql": "wms_capacity_rate_terms wms_capacity_resources",
  "migrations/20261231194020_hub_rental_deposits.sql": "wms_capacity_operator_grants wms_capacity_rate_terms wms_capacity_reservations",
  "migrations/20261231194021_hub_deposit_credit_evidence.sql": "wms_capacity_reservations",
  "migrations/20261231194030_hub_quality_disposition_ledger.sql": "wms_assembly_bom_checks wms_assembly_grants wms_assembly_issues wms_assembly_outputs wms_assembly_plans wms_assembly_quality_releases wms_assembly_quality_reviews wms_assembly_quality_seals",
  "migrations/20261231195210_hub_checkout_groups.sql": "wms_commerce_bindings",
  "migrations/20261231195220_hub_rework_successor.sql": "wms_assembly_bom_approvals wms_assembly_bom_components wms_assembly_bom_drafts wms_assembly_grants wms_assembly_issue_seals wms_assembly_issues wms_assembly_outputs wms_assembly_plan_inputs wms_assembly_plan_seals wms_assembly_plans wms_assembly_quality_releases wms_assembly_quality_reviews wms_assembly_quality_seals wms_capacity_entitlements wms_capacity_reservations wms_capacity_resources",
  "migrations/20261231195240_hub_merchant_fee_previews.sql": "wms_commerce_offers",
  // Site-scoped rate reviewer service, exact three already promoted capacity references.
  "pricing/warehouseRates.js": "wms_capacity_entitlements wms_capacity_rate_terms wms_capacity_resources",
  "security/dataClassification.js": "dock_commands dock_doors dock_driver_credential_end dock_driver_credentials dock_events dock_facilities dock_grants dock_operational_events dock_resources dock_templates dock_yard_events dock_yard_spots wms_assembly_bom_approvals wms_assembly_bom_checks wms_assembly_bom_drafts wms_assembly_grants wms_assembly_plan_inputs wms_assembly_quality_checks wms_assembly_quality_releases wms_capacity_rate_terms wms_capacity_reservations wms_commerce_order_holds",
  "security/dataClassificationRegistry.json": "dock_active dock_arrivals dock_blackouts dock_commands dock_door_claims dock_doors dock_events dock_facilities dock_facility_plan_grants dock_gate_grants dock_grants dock_hours dock_invitations dock_operational_events dock_plans dock_resources dock_templates dock_yard_claims dock_yard_events dock_yard_spots wms_assembly_bom_approvals wms_assembly_bom_checks wms_assembly_bom_components wms_assembly_bom_drafts wms_assembly_grants wms_assembly_issue_seals wms_assembly_issues wms_assembly_outputs wms_assembly_plan_inputs wms_assembly_plan_seals wms_assembly_plans wms_assembly_quality_checks wms_assembly_quality_releases wms_assembly_quality_reviews wms_assembly_quality_seals wms_capacity_entitlements wms_capacity_operator_grants wms_capacity_rate_terms wms_capacity_reservations wms_capacity_resources wms_commerce_bindings wms_commerce_grants wms_commerce_hold_grants wms_commerce_offers wms_commerce_order_holds",
  "services/dockDriverRequest.js": "dock_manage_driver_request dock_submit_driver_request",
  "services/hubCommerceRuntime.js": "wms_commerce_bindings wms_commerce_offers wms_commerce_order_holds",
  "services/hubCommerceService.js": "commerceBindingRepository commerceOfferRepository commerceOrderHoldRepository wms_assembly_outputs wms_assembly_quality_releases wms_commerce_bindings wms_commerce_grants wms_commerce_hold_grants wms_commerce_order_holds",
  "services/hubDockRuntime.js": "staging/dock-yard/router",
  "services/hubFinanceService.js": "wms_assembly_issues wms_assembly_outputs wms_assembly_plan_inputs wms_assembly_plans wms_assembly_quality_releases wms_assembly_quality_seals wms_capacity_reservations",
  "services/hubMaterialProcurementService.js": "wms_assembly_issue_seals wms_assembly_plan_inputs wms_assembly_plans",
  "services/hubMeterInvoiceService.js": "wms_capacity_rate_terms wms_capacity_resources",
  "services/hubMixedReceiving.js": "wms_capacity_reservations",
  "services/hubOnboarding.js": "wms_capacity_resources",
  "services/hubOperationsRuntime.js": "dock_active dock_arrivals dock_invitations wms_assembly_bom_approvals wms_assembly_bom_checks wms_assembly_bom_components wms_assembly_bom_drafts wms_assembly_grants wms_assembly_issue_seals wms_assembly_issues wms_assembly_outputs wms_assembly_plan_inputs wms_assembly_plan_seals wms_assembly_plans wms_assembly_quality_checks wms_assembly_quality_releases wms_assembly_quality_reviews wms_assembly_quality_seals wms_capacity_entitlements wms_capacity_operator_grants wms_capacity_reservations wms_capacity_resources",
  "services/hubOperationsService.js": "assemblyIssueRepository assemblyOutputRepository assemblyPlanRepository assemblyQualityRepository capacityRateTerms capacityReservationRepository dock_active dock_arrivals dock_invitations wms_assembly_bom_approvals wms_assembly_bom_checks wms_assembly_bom_components wms_assembly_bom_drafts wms_assembly_grants wms_assembly_issues wms_assembly_outputs wms_assembly_plans wms_assembly_quality_releases wms_assembly_quality_seals wms_capacity_entitlements wms_capacity_operator_grants wms_capacity_reservations wms_capacity_resources",
  "services/hubReceiving.js": "dock_active dock_arrivals dock_invitations wms_capacity_reservations",
  "services/hubRentalDepositService.js": "wms_capacity_operator_grants wms_capacity_rate_terms wms_capacity_reservations wms_capacity_resources",
  "services/hubStationCustody.js": "wms_assembly_quality_releases wms_commerce_order_holds",
};
const stagedNames=files.map(file=>path.basename(file,path.extname(file)));
const symbols=[...stagedNames,...stagedTables,'wms_inspect_station_handoff',
  'dock_carrier_scorecard','dock_manage_driver_request','dock_submit_driver_request','dock_driver_scope','dockDriverRequest',
  'staging/dock-yard/router','staging/dock-yard/scheduling.sql','staging/dock-yard/gate.sql','staging/dock-yard/operations.sql','staging/dock-yard/yard-staging.sql',
  'staging/dock-yard/driver-request.sql','staging/dock-yard/carrier-scorecard.sql'];
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const forbidden=new RegExp('(?:'+symbols.map(escape).join('|')+')\\b','g');
function references(text){return [...new Set(text.match(forbidden)||[])].sort();}
function walk(dir){
  const result=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isSymbolicLink()||['node_modules','.git','staging','scripts','__tests__','test','tests','coverage','logs'].includes(entry.name))continue;
    const p=path.join(dir,entry.name);
    if(entry.isDirectory())result.push(...walk(p));
    else if(/\.(?:js|cjs|mjs|ts|json|sql)$/.test(entry.name)&&!entry.name.endsWith('.test.js'))result.push(p);
  }
  return result;
}
test('only the explicitly migrated Hub WMS and Dock tables are in the live registry',()=>{
  assert.ok(stagedTables.size>50);
  for(const [file,list] of Object.entries(promotions)){
    const actual=new Set([...tables(path.join(root,'migrations'),[file],'wms'),...tables(path.join(root,'migrations'),[file],'dock')]);
    assert.deepEqual([...actual].filter(name=>stagedTables.has(name)).sort(),list.split(' ').sort(),file);
  }
  for(const name of promoted)assert.ok(stagedTables.has(name),name);
  for(const name of stagedTables)assert.equal(Object.hasOwn(registry.tables,'public.'+name),promoted.has(name),name);
  assert.ok([...stagedTables].some(name=>!promoted.has(name)),'unpromoted staging fence must remain nonempty');
});
test('runtime and migration references are fenced to exact approved Hub file and symbols',()=>{
  const actual={};
  for(const p of walk(root)){
    const names=references(fs.readFileSync(p,'utf8'));
    if(names.length)actual[path.relative(root,p).split(path.sep).join('/')]=names.join(' ');
  }
  assert.deepEqual(actual,reviewedReferences);
});
test('promoted Hub entry points and staged repository consumers retain explicit runtime gates',()=>{
  const source=file=>fs.readFileSync(path.join(root,file),'utf8');
  const logistics=source('routes/logistics.js');
  const mounts={
    'hub-operations':'hubOperations','hub-commerce':'hubCommerce','hub-finance':'hubFinance',
    'hub-materials':'hubMaterialProcurement','dock-scheduling':'hubDockOperations',
    'hub-quality':'hubQualityDisposition',
    'hub-rework':'hubRework','hub-fees':'hubMerchantFees',
  };
  for(const [mount,route] of Object.entries(mounts)){
    assert.match(logistics,new RegExp("router\\.use\\('/"+mount+"',\\s*requireAuth,\\s*requireHubOperations,\\s*rejectImpersonated,\\s*require\\('\\./"+route+"'\\)"));
    assert.match(source('routes/'+route+'.js'),/\brequireHubOperations\b/,route);
  }
  for(const runtime of ['hubOperationsRuntime','hubCommerceRuntime','hubDockRuntime']){
    assert.match(source('services/'+runtime+'.js'),/\bassertHubOperationsEnabled\s*\(/,runtime);
  }
  const gate=source('services/hubOperationsGate.js');
  assert.match(gate,/OXSTEED_HUB_OPERATIONS_ENABLED\s*===\s*'true'/);
  assert.match(gate,/WMS_RUNTIME_ENABLED\s*===\s*'true'/);
  assert.match(gate,/OXSTEED_HUB_TRIAL\s*!==\s*'true'/);
  // The reviewed staged router is reused behind the five-role readiness
  // runtime, but unpromoted driver and carrier scorecard hooks stay absent.
  const dockRuntime=source('services/hubDockRuntime.js');
  assert.match(dockRuntime,/verifyOperationPools\(/);
  assert.match(dockRuntime,/verifyYardPools\(/);
  assert.doesNotMatch(source('staging/dock-yard/router.js'),/dockDriverRequest|dock_manage_driver_request|dock_submit_driver_request|dock_carrier_scorecard|carrier-scorecard|driver-request/);
});

test('only explicitly reviewed staged modules are linked, including their transitive staged dependencies',()=>{
  const direct={
    'services/hubCommerceService.js':[
      'staging/wms/commerceBindingRepository.js','staging/wms/commerceOfferRepository.js','staging/wms/commerceOrderHoldRepository.js',
    ],
    'services/hubDockRuntime.js':['staging/dock-yard/router.js'],
    'services/hubOperationsService.js':[
      'staging/wms/assemblyIssueRepository.js','staging/wms/assemblyOutputRepository.js','staging/wms/assemblyPlanRepository.js',
      'staging/wms/assemblyQualityRepository.js','staging/wms/capacityRateTerms.js','staging/wms/capacityReservationRepository.js',
    ],
  };
  const transitive={
    'staging/wms/capacityReservationRepository.js':['staging/wms/capacityRateTerms.js','staging/wms/capacityReservationContracts.js'],
    'staging/wms/commerceOrderHoldRepository.js':['staging/wms/commerceHoldAllocator.js'],
  };
  function links(file){
    const code=fs.readFileSync(path.join(root,file),'utf8');
    const result=[];
    // Only static relative imports are supported here; this lexical fence
    // supplements rather than substitutes the runtime DB permission proof.
    for(const m of code.matchAll(/(?:\b(?:require|import)\s*\(\s*|\bfrom\s+|\bimport\s+)['"]([^'"]+)['"]/g)){
      if(!m[1].startsWith('.'))continue;
      let resolved=path.relative(root,path.resolve(root,path.dirname(file),m[1])).split(path.sep).join('/');
      if(!/^staging\/(?:wms|dock-yard)\//.test(resolved))continue;
      if(!path.extname(resolved))resolved+='.js';
      result.push(resolved);
    }
    return [...new Set(result)].sort();
  }
  const actualDirect={};
  for(const p of walk(root).filter(p=>/\.(?:js|cjs|mjs|ts)$/.test(p))){
    const file=path.relative(root,p).split(path.sep).join('/');
    const found=links(file);
    if(found.length)actualDirect[file]=found;
  }
  for(const expected of Object.values(direct))expected.sort();
  assert.deepEqual(actualDirect,direct);
  const pending=Object.values(direct).flat(),visited=new Set(),actualTransitive={};
  while(pending.length){
    const file=pending.pop();
    if(visited.has(file))continue;
    visited.add(file);
    const found=links(file);
    if(found.length)actualTransitive[file]=found;
    pending.push(...found);
  }
  for(const expected of Object.values(transitive))expected.sort();
  assert.deepEqual(actualTransitive,transitive);
});

test('new metering and deposit activity stays gated while existing protective resolutions remain reachable',()=>{
  const source=file=>fs.readFileSync(path.join(root,file),'utf8');
  const logistics=source('routes/logistics.js');
  // Do not globally disable existing refund/dispute access on a pause.
  assert.match(logistics,/router\.use\('\/hub-meter-invoices',\s*requireAuth,\s*rejectImpersonated,\s*require\('\.\/hubMeterInvoice'\)\)/);
  assert.match(logistics,/router\.use\('\/hub-deposits',\s*requireAuth,\s*rejectImpersonated,\s*require\('\.\/hubRentalDeposits'\)\)/);
  const meter=source('services/hubMeterInvoiceService.js');
  for(const method of ['offerPolicy','acceptPolicy','createInvoice','payInvoice']){
    assert.match(meter,new RegExp('async function '+method+'\\([^)]*\\)\\s*\\{\\s*assertHubOperationsEnabled\\(\\);'),method);
  }
  const deposit=source('services/hubRentalDepositService.js');
  assert.match(deposit,/function gate\(\)\s*\{assertHubOperationsEnabled\(\);check\(process\.env\.OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED==='true'/);
  for(const method of ['configure','authorize']){
    assert.match(deposit,new RegExp('async function '+method+'\\([^)]*\\)\\s*\\{\\s*gate\\(\\);'),method);
  }
  const meterRoute=source('routes/hubMeterInvoice.js'),depositRoute=source('routes/hubRentalDeposits.js');
  assert.match(meterRoute,/router\.post\('\/merchant\/:custodyId\/invoices\/:invoiceId\/pay',\.\.\.merchantNew,verify,terms,restriction,paymentsLimiter/);
  assert.match(meterRoute,/router\.post\('\/admin\/:custodyId\/invoices\/:invoiceId\/review',requireAdmin,requirePermission\('manage_disputes'\),requirePermission\('manage_financials'\),paymentsLimiter,requireSensitiveReauth/);
  assert.match(depositRoute,/router\.post\('\/reservations\/:reservationId\/settle',requireAdmin,requirePermission\('manage_disputes'\),requirePermission\('manage_financials'\),paymentsLimiter,requireSensitiveReauth/);
  assert.match(depositRoute,/router\.post\('\/reservations\/:reservationId\/refund',paymentsLimiter/);
  // Mine-only access works during pause, but must never widen to current
  // business owner, expose a new policy or unlock new quote/pay controls.
  assert.match(meterRoute,/router\.get\(\['\/my\/invoices','\/mine'\],authenticatedReadLimiter,wrap\(req=>tx\(svc\.myInvoices,actor\(req\)\)\)\)/);
  assert.match(depositRoute,/router\.get\('\/mine',wrap\(req=>svc\.listMine\(actor\(req\)\)\)\)/);
  const invoiceMine=meter.slice(meter.indexOf('async function myInvoices('),meter.indexOf('async function adminDisputes('));
  assert.match(invoiceMine,/WHERE merchant_user_id=\$1 AND state<>'draft'/);
  assert.match(invoiceMine,/return \{invoices,policies:\[\],canCreateNew:false\}/);
  assert.doesNotMatch(invoiceMine,/merchantNew|payInvoice|acceptPolicy|createInvoice/);
  const depositMine=deposit.slice(deposit.indexOf('async function listMine('),deposit.indexOf('async function getTerms('));
  assert.match(depositMine,/WHERE payer_user_id=\$1/);
  assert.match(depositMine,/if\(buyer\(r,userId\)\)/);
  assert.match(deposit,/const buyer=\(r,userId\)=>r\.actor_id===userId/);
  assert.match(deposit,/async function getTerms\([^)]*\)\s*\{\s*assertHubOperationsEnabled\(\);/);

});

test('checkout grouping, successor rework, supplier funding and fee preview are separately scoped and gated',()=>{
  const source=file=>fs.readFileSync(path.join(root,file),'utf8');
  const commerce=source('routes/hubCommerce.js'),commerceService=source('services/hubCommerceService.js');
  assert.match(commerce,/router\.post\('\/groups',\.\.\.checkout,/);
  assert.match(commerce,/router\.post\('\/groups\/quote',wrap\(req=>svc\.getGroupQuote/);
  assert.match(commerceService,/async function requestGroup\([^)]*\)\s*\{\s*gate\(\);/);
  assert.match(commerceService,/FROM hub_marketplace_checkout_groups WHERE id=\$1 AND buyer_user_id=\$2/);
  const rework=source('routes/hubRework.js');
  assert.match(rework,/runtime\('merchant'\)/);
  assert.match(rework,/runtime\('operator'\)/);
  assert.match(rework,/r\.post\('\/merchant\/:site\/plan',strictLimiter,wrap\('merchant',svc\.plan\)\)/);
  assert.match(rework,/r\.post\('\/operator\/:site\/execute',strictLimiter,wrap\('operator',svc\.execute\)\)/);
  assert.match(source('migrations/20261231195220_hub_rework_successor.sql'),/REVOKE ALL ON FUNCTION/);
  const material=source('routes/hubMaterialProcurement.js');
  assert.match(material,/router\.use\(requireAuth,requireHubOperations,rejectImpersonated\)/);
  assert.match(material,/router\.post\('\/supplier\/:sourceId\/attest',verify,terms,strictLimiter/);
  assert.match(material,/router\.post\('\/:custodyId\/supplier\/:sourceId\/fund',haiti,verify,terms,restriction,paymentsLimiter/);
  assert.match(material,/router\.post\('\/:custodyId\/supplier\/:sourceId\/allocate',haiti,requireLogisticsCapability\('warehouse.manage'\),strictLimiter/);
  const fee=source('routes/hubMerchantFees.js'),feeService=source('services/hubMerchantFeeService.js');
  assert.match(fee,/router\.post\('\/admin\/:custodyId\/proposals',requireAdmin,requirePermission\('manage_financials'\),requirePermission\('manage_operations'\),strictLimiter,requireSensitiveReauth/);
  assert.match(feeService,/function gate\(\)\{assertHubOperationsEnabled\(\);check\(process\.env\.OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED==='true'/);
  for(const method of ['offer','workspace','decide','createPreview']){
    assert.match(feeService,new RegExp('async function '+method+'\\([^)]*\\)\\s*\\{\\s*gate\\(\\);'),method);
  }
  assert.doesNotMatch(feeService,/postJournalTransaction|spendWithCredit|captureCreditHold/);
  assert.match(source('migrations/20261231195240_hub_merchant_fee_previews.sql'),/CHECK\(fee_bps=0 AND fee_minor=0 AND fee_state='not_due' AND fee_transaction_id IS NULL\)/);
});

test('legacy product surface only reads the reviewed binding and fences operational availability',()=>{
 const source=file=>fs.readFileSync(path.join(root,file),'utf8');
 const product=source('controllers/businessProductsController.js'),routes=source('routes/businessProducts.js');
 assert.doesNotMatch(product,/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+(?:public\.)?wms_commerce_bindings\b/i);
 for(const path of ["'/:businessId/products'","'/:businessId/products/:productId'"]){
   const route=routes.split('\n').find(line=>line.includes('router.get')&&line.includes(path));
   assert.match(route,/requireAuth.*requireBusinessAccess.*requirePermission\('products.view'\)/);
 }
 assert.match(product,/hubOperationsEnabled\(\).*OXSTEED_HUB_COMMERCE_ENABLED/);
 assert.match(product,/JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms'/);
 assert.match(product,/c.business_product_id=p.id AND c.seller_business_id=p.business_id/);
 assert.match(product,/FROM business_products WHERE id = \$1 AND business_id = \$2 AND deleted_at IS NULL FOR UPDATE/);
 assert.doesNotMatch(product,/custodyId\s*:/,'no raw custody identifier in legacy DTO');
});

test('mixed physical pallet stays hard off and outside active migrations/registry',()=>{
  assert.match(fs.readFileSync(path.join(root,'services/hubMixedReceiving.js'),'utf8'),/const MIXED_RECEIPTS_ACTIVE=false;/);
  assert.equal(Object.hasOwn(registry.tables,'public.hub_ops_mixed_receipts'),false);
  for(const m of fs.readdirSync(path.join(root,'migrations')).filter(f=>f.endsWith('.sql')))
    assert.doesNotMatch(fs.readFileSync(path.join(root,'migrations',m),'utf8'),/hub_ops_mixed_receipts/);
  assert.match(fs.readFileSync(path.join(stage,'hub-mixed-receipt.sql'),'utf8'),/CREATE TABLE public\.hub_ops_mixed_receipts/);
});

test('lot recall projection remains hard off and outside the active migration runner',()=>{
  assert.match(fs.readFileSync(path.join(root,'services/hubRecallService.js'),'utf8'),/const RECALL_IMPACT_ACTIVE=false;/);
  for(const m of fs.readdirSync(path.join(root,'migrations')).filter(f=>f.endsWith('.sql')))
    assert.doesNotMatch(fs.readFileSync(path.join(root,'migrations',m),'utf8'),/hub_recall_impact/);
  assert.match(fs.readFileSync(path.join(stage,'hub-recall-impact.sql'),'utf8'),/CREATE FUNCTION public\.hub_recall_impact/);
});

test('cold chain containment is not a sensor clearance or active migration',()=>{
  const source=fs.readFileSync(path.join(root,'services/parcelColdChainContainment.js'),'utf8');
  assert.match(source,/const COLD_CONTAINMENT_ACTIVE=false;/);
  assert.doesNotMatch(source,/process\.env/);
  for(const m of fs.readdirSync(path.join(root,'migrations')).filter(f=>f.endsWith('.sql')))
    assert.doesNotMatch(fs.readFileSync(path.join(root,'migrations',m),'utf8'),/wms_cold_containment_guard/);
  const sql=fs.readFileSync(path.join(stage,'cold-chain-containment.sql'),'utf8');
  assert.match(sql,/CREATE TRIGGER zzz_wms_cold_containment/);
  assert.match(sql,/policy\.cold_chain IS FALSE AND policy\.min_c IS NULL AND policy\.max_c IS NULL/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.wms_cold_containment_guard\(\) FROM PUBLIC/);
});

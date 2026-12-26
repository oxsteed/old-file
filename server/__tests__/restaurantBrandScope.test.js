'use strict';

// Controller + real brand, HQ, location scope and FX services against a
// synthetic query boundary. The only mocked authorization inputs are the
// resolved restaurant memberships and permission decisions; never live data.
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/scopeModel', () => ({ resolveRestaurantAccess: jest.fn() }));
jest.mock('../services/permissionsService', () => ({ hasRestaurantPermission: jest.fn() }));
jest.mock('../services/businessAuditLog', () => ({ logBusinessAction: jest.fn() }));
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { hasRestaurantPermission } = require('../services/permissionsService');
const controller = require('../controllers/restaurantBrandController');
const franchiseController = require('../controllers/restaurantFranchiseReportController');
const franchiseService = require('../services/restaurantFranchiseReportService');
const brand = require('../services/restaurantBrandService');
const pool = require('../db');
const AppError = require('../utils/appError');

const RESTAURANTS = [
  { id: '11', business_id: '101', display_name: 'Permitted concept', currency_code: 'USD' },
  { id: '22', business_id: '202', display_name: 'Second concept', currency_code: 'JPY' },
  { id: '33', business_id: '303', display_name: 'Other tenant concept', currency_code: 'KWD' },
  { id: '44', business_id: '404', display_name: 'No stores concept', currency_code: 'USD' },
];
const STORE_DATA = [
  { id: '1101', restaurant_id: '11', name: 'Allowed store', region_id: '112', sales: [['USD', 4, 1000], ['JPY', 1, 200]], audit: '80', findings: 2, checklist: [2, 50], training: [3, 66.7], overdue: 1 },
  { id: '1102', restaurant_id: '11', name: 'Denied same-concept store', region_id: '113', sales: [['USD', 7, 9000]], audit: '10', findings: 100, checklist: [8, 100], training: [7, 0], overdue: 7 },
  { id: '1103', restaurant_id: '11', name: 'Denied same-region store', region_id: '112', sales: [], audit: null, findings: 0, checklist: [0, null], training: [0, null], overdue: 0 },
  { id: '2201', restaurant_id: '22', name: 'Allowed second concept', region_id: '221', sales: [['JPY', 2, 300], ['USD', 1, 250]], audit: '100', findings: 3, checklist: [6, 100], training: [1, 100], overdue: 0 },
  { id: '3301', restaurant_id: '33', name: 'Denied other tenant', region_id: '331', sales: [['KWD', 3, 7000]], audit: '40', findings: 45, checklist: [4, 0], training: [5, 20], overdue: 4 },
];
const REGIONS = {
  11: [
    { id: '111', restaurant_id: '11', parent_region_id: null, path: ['111'], name: 'Visible root', store_count: 0 },
    { id: '112', restaurant_id: '11', parent_region_id: '111', path: ['111', '112'], name: 'Visible permitted region', store_count: 2 },
    { id: '113', restaurant_id: '11', parent_region_id: '111', path: ['111', '113'], name: 'Denied sibling region', store_count: 1 },
  ],
  22: [{ id: '221', restaurant_id: '22', parent_region_id: null, path: ['221'], name: 'Second region', store_count: 1 }],
  33: [{ id: '331', restaurant_id: '33', parent_region_id: null, path: ['331'], name: 'Other tenant region', store_count: 1 }],
  44: [{ id: '441', restaurant_id: '44', parent_region_id: null, path: ['441'], name: 'No stores region', store_count: 0 }],
};
let access;
let rollups;
let policyExists;
let missingJPYRate;
let assignmentRows;
let unknownCurrency;
const AGREEMENT_A='00000000-0000-4000-8000-0000000000a1';
const AGREEMENT_B='00000000-0000-4000-8000-0000000000b1';
const AGREEMENT_C='00000000-0000-4000-8000-0000000000c1';
const AGREEMENTS={
  [AGREEMENT_A]:{agreement_id:AGREEMENT_A,application_id:'app-a',owner_user_id:'fixture-member',royalty_bps:500,marketing_fee_bps:100,initial_fee_cents:500000,currency:'USD',mapping_source:'manual'},
  [AGREEMENT_B]:{agreement_id:AGREEMENT_B,application_id:'app-b',owner_user_id:'other-franchisee',royalty_bps:900,marketing_fee_bps:300,initial_fee_cents:900000,currency:'USD',mapping_source:'manual'},
  [AGREEMENT_C]:{agreement_id:AGREEMENT_C,application_id:'app-c',owner_user_id:'unrelated-franchisee',royalty_bps:700,marketing_fee_bps:200,initial_fee_cents:700000,currency:'KWD',mapping_source:'manual'},
};
const MAPPINGS={1101:AGREEMENT_A,1102:AGREEMENT_B,1103:AGREEMENT_A,2201:AGREEMENT_A,3301:AGREEMENT_C};

function storesFor(restaurantId, locationIds = null) {
  return STORE_DATA.filter(s => Number(s.restaurant_id) === Number(restaurantId)
    && (locationIds == null || locationIds.map(Number).includes(Number(s.id))));
}

function resMock() { return { json: jest.fn() }; }
async function call(method, userId = 'fixture-member') {
  const res = resMock(), next = jest.fn();
  await (method==='getFranchiseReport'?franchiseController:controller)[method]({ params: { brandId: '7' }, user: { id: userId }, query: { from: '2026-01-01', to: '2026-02-01' } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res.json.mock.calls[0][0];
}
function scope(entries) {
  access = entries;
  assignmentRows = Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, entry.locations || []]));
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  rollups = [];
  policyExists = true;
  missingJPYRate = false;
  unknownCurrency = false;
  scope({ 11: { role: 'manager', locations: [1101] }, 22: { role: 'owner' } });
  resolveRestaurantAccess.mockImplementation(async (_user, id) => {
    const entry = access[id];
    if (!entry) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    return { id, business_id: Number(RESTAURANTS.find(r => Number(r.id) === id).business_id), effective_role: entry.role, effective_membership_id: 'fixture-member-record' };
  });
  hasRestaurantPermission.mockImplementation(async (restaurant, _user, grant) => {
    expect(grant).toEqual([expect.stringMatching(/^(settings|reports)\.view$/)]);
    return access[restaurant.id]?.denied !== true;
  });
  mockQuery.mockImplementation(async (sql, params = []) => {
    const rows = value => ({ rows: value });
    if (/FROM restaurant_brands WHERE id/.test(sql)) return rows([{ id: '7', name: 'Fixture brand', slug: 'fixture-brand', status: 'active' }]);
    if (/WHERE fr.brand_id = \$1/.test(sql)) return rows(Number(params[0]) === 7 ? RESTAURANTS : []);
    if (/FROM restaurant_location_memberships lm/.test(sql)) return rows((assignmentRows[params[0]] || []).map((id, i) => ({ id: i+1, location_id: String(id), membership_id: 'fixture-member-record', location_name: 'Synthetic location' })));
    if (/WITH RECURSIVE visible_regions AS/.test(sql)) {
      const stores = storesFor(params[0],params[1]);
      const regions = REGIONS[params[0]] || [];
      const visible = new Set(stores.flatMap(store => regions.find(region => region.id===store.region_id)?.path || []));
      return rows(regions.filter(region=>visible.has(region.id)).map(region=>({...region,store_count:stores.filter(s=>s.region_id===region.id).length})));
    }
    if (/WITH RECURSIVE tree AS/.test(sql)) return rows(REGIONS[params[0]] || []);
    if (/FROM restaurant_locations l/.test(sql) && /WHERE l.restaurant_id = \$1/.test(sql) && /l.is_primary,/.test(sql)) {
      return rows(storesFor(params[0], params[1]).map(s => ({ ...s, is_primary: Number(s.id)%100===1, status: 'active' })));
    }
    if (/FROM franchise_applications fa/.test(sql) && /WHERE fa.owner_user_id/.test(sql)) return rows(Object.values(AGREEMENTS).filter(a=>a.owner_user_id===params[0]));
    if (/FROM franchise_location_agreements fla/.test(sql) && /fla.location_id = \$1/.test(sql)) return rows(MAPPINGS[params[0]]?[AGREEMENTS[MAPPINGS[params[0]]]]:[]);
    if (/FROM restaurant_locations/.test(sql) && /status <> 'archived'/.test(sql) && /ORDER BY (?:l\.)?is_primary DESC/.test(sql)) {
      const assigned = params.slice(1).find(Array.isArray) || null;
      const franchisee = params.slice(1).find(value=>typeof value==='string');
      return rows(storesFor(params[0],assigned).filter(s=>!franchisee||AGREEMENTS[MAPPINGS[s.id]]?.owner_user_id===franchisee).map(s=>({...s,currency_code:'USD',timezone:'UTC'})));
    }
    if (/FROM franchise_royalty_failures/.test(sql)) return rows(params[0].includes(AGREEMENT_A)?[{agreement_id:AGREEMENT_A,failed_count:99,failed_amount_cents:90000,last_failed_at:'2026-01-15T00:00:00Z'}]:[]);
    if (/FROM platform_ledger/.test(sql) && /franchise_royalty/.test(sql)) return rows(params[0].includes(AGREEMENT_A)?[{agreement_id:AGREEMENT_A,currency:'usd',accrued_cents:99999}]:[]);
    if (/FROM restaurant_locations l/.test(sql) && /WHERE l.restaurant_id = \$1/.test(sql) && /name AS display_name/.test(sql)) {
      return rows(storesFor(params[0], params[1]).map(s => ({ ...s, display_name: s.name, status: 'active' })));
    }
    if (/FROM order_financials GROUP BY location_id/.test(sql)) {
      rollups.push({ type: 'sales', restaurant: Number(params[0]), locations: params[4].map(Number) });
      return rows(storesFor(params[0], params[4]).flatMap(s => (unknownCurrency&&s.id==='1101'?[...s.sales,[null,1,31]]:s.sales).map(([currency_code,order_count,net_collected_cents]) => ({ location_id:s.id,currency_code,order_count,net_collected_cents:String(net_collected_cents) }))));
    }
    if (/WITH checklist AS/.test(sql)) {
      rollups.push({ type: 'compliance', restaurant: Number(params[0]), locations: params[1].map(Number) });
      return rows(storesFor(params[0], params[1]).map(s => ({ location_id:s.id,checklist_runs:s.checklist[0],checklist_completion_percent:s.checklist[1] == null ? null : String(s.checklist[1]),training_assignments:s.training[0],training_completion_percent:s.training[1] == null ? null : String(s.training[1]),overdue_training:s.overdue })));
    }
    if (/latest_audit_score_percent/.test(sql)) {
      rollups.push({ type: 'health', restaurant: Number(params[0]), locations: params[1].map(Number) });
      return rows(storesFor(params[0], params[1]).map(s => ({ location_id:s.id,latest_audit_score_percent:s.audit,open_findings:s.findings })));
    }
    if (/FROM restaurant_fx_policies WHERE brand_id/.test(sql)) return rows(policyExists ? [{ reporting_currency:'USD',rate_source:'stored',rate_date_mode:'period_end' }] : []);
    if (/FROM restaurant_fx_policies WHERE restaurant_id/.test(sql)) return rows([]);
    if (/SELECT l.currency_code AS location_currency/.test(sql)) return rows([{ location_currency: RESTAURANTS.find(r => Number(r.id)===Number(params[0])).currency_code }]);
    if (/FROM restaurant_fx_rates/.test(sql)) {
      if (params[0]==='JPY' && params[1]==='USD' && !missingJPYRate) return rows([{ base_currency:'JPY', quote_currency:'USD', rate:'0.01', rate_date:'2026-02-01', source:'manual' }]);
      if (params[0]==='KWD' && params[1]==='USD') return rows([{ base_currency:'KWD', quote_currency:'USD', rate:'3.25', rate_date:'2026-02-01', source:'manual' }]);
      return rows([]);
    }
    throw Error('Unexpected synthetic query: '+sql);
  });
});

test('assigned same-restaurant scope and inaccessible other tenant are excluded before comparison ranking, totals and FX', async () => {
  const result = await call('getStoreComparison');
  expect(result.restaurants.map(r=>[r.restaurant.id,r.stores.map(s=>s.id)])).toEqual([[11,[1101]],[22,[2201]]]);
  expect(result.ranked.map(s=>s.id)).toEqual([1101,2201]);
  expect(result.storeCount).toBe(2);
  expect(result.totals).toEqual([{currencyCode:'USD',netCollectedCents:1250},{currencyCode:'JPY',netCollectedCents:500}]);
  expect(result.converted).toMatchObject({reportingCurrency:'USD',convertedTotalCents:1750,rateDate:'2026-02-01',isDefaultPolicy:false,lines:[{currencyCode:'USD',amountCents:1250,convertedCents:1250},{currencyCode:'JPY',amountCents:500,convertedCents:500}]});
  expect(rollups).toEqual(
    [{type:'sales',restaurant:11,locations:[1101]},{type:'health',restaurant:11,locations:[1101]},{type:'compliance',restaurant:11,locations:[1101]},
    {type:'sales',restaurant:22,locations:[2201]},{type:'health',restaurant:22,locations:[2201]},{type:'compliance',restaurant:22,locations:[2201]}]);
  expect(result.scope).toMatchObject({totalsScoped:true});
  expect(mockQuery.mock.calls.filter(([sql])=>/FROM restaurant_fx_rates/.test(sql)).map(([,params])=>params.slice(0,2))).toEqual([['JPY','USD']]);
  expect(mockQuery.mock.calls.filter(([sql])=>/name AS display_name/.test(sql)).map(([,params])=>[Number(params[0]),params[1] ?? null])).toEqual([[11,[1101]],[22,null]]);
});

test('compliance is weighted only by the exact requested stores, with no whole-brand counts or means', async () => {
  const result=await call('getCompliance');
  expect(result.stores.map(s=>[s.restaurantId,s.id])).toEqual([[11,1101],[22,2201]]);
  expect(result).toMatchObject({storeCount:2,checklistRuns:8,trainingAssignments:4,overdueTraining:1,openFindings:5,checklistCompletionPercent:87.5,trainingCompletionPercent:75,averageAuditScorePercent:90,scope:{totalsScoped:true}});
  expect(rollups.every(r=>r.locations.every(id=>[1101,2201].includes(id)))).toBe(true);
});

test('owner / all scope preserves native totals, old rank ordering, compliance and trusted worker default', async () => {
  scope({11:{role:'owner'},22:{role:'owner'},33:{role:'owner'},44:{role:'owner'}});
  const result=await call('getStoreComparison');
  expect(result.ranked.map(s=>s.id)).toEqual([1102,3301,1101,2201,1103]);
  expect(result.totals).toEqual([{currencyCode:'USD',netCollectedCents:10250},{currencyCode:'JPY',netCollectedCents:500},{currencyCode:'KWD',netCollectedCents:7000}]);
  expect(result.storeCount).toBe(5);
  expect(result.converted.convertedTotalCents).toBe(13025);
  const trusted=await brand.getStoreComparison(pool,{brandId:7,from:result.from,to:result.to});
  expect(trusted.ranked).toEqual(result.ranked);
  expect(trusted.totals).toEqual(result.totals);
  const compliance=await call('getCompliance');
  expect(compliance).toMatchObject({storeCount:5,checklistRuns:20,trainingAssignments:16,overdueTraining:12,openFindings:150,checklistCompletionPercent:75,trainingCompletionPercent:25,averageAuditScorePercent:57.5});
});

test('accessible brand with no visible stores returns no native or converted monetary or compliance data', async () => {
  scope({11:{role:'manager',locations:[9999]},22:{role:'owner',denied:true},44:{role:'manager',locations:[4401]}});
  const result=await call('getStoreComparison');
  expect(result).toMatchObject({storeCount:0,restaurants:[],ranked:[],totals:[],converted:null,scope:{totalsScoped:true}});
  expect(rollups).toEqual([]);
  expect(mockQuery.mock.calls.some(([sql])=>/restaurant_fx_/.test(sql))).toBe(false);
  expect((await call('getOverview')).restaurants).toEqual([]);
  expect(await call('getCompliance')).toMatchObject({storeCount:0,stores:[],checklistRuns:0,trainingAssignments:0,overdueTraining:0,openFindings:0,checklistCompletionPercent:null,trainingCompletionPercent:null,averageAuditScorePercent:null,scope:{totalsScoped:true}});
  expect(rollups).toEqual([]);
});

test('default policy uses the existing first accessible restaurant anchor; missing FX rate stays unavailable', async () => {
  policyExists=false;missingJPYRate=true;
  const result=await call('getStoreComparison');
  expect(result.converted).toMatchObject({reportingCurrency:'USD',isDefaultPolicy:true,convertedTotalCents:null,missingCurrencies:['JPY']});
  expect(result.totals).toEqual([{currencyCode:'USD',netCollectedCents:1250},{currencyCode:'JPY',netCollectedCents:500}]);
});

test('no access or denied settings.view is indistinguishable from missing brand', async () => {
  scope({11:{role:'manager',denied:true,locations:[1101]}});
  await expect(call('getStoreComparison')).rejects.toMatchObject({statusCode:404,code:'brand_not_found'});
  await expect(call('getCompliance')).rejects.toMatchObject({statusCode:404,code:'brand_not_found'});
  expect(rollups).toEqual([]);
});

test('overview region tree contains permitted regions and necessary ancestors with scoped direct store counts', async () => {
  const result=await call('getOverview');
  expect(result.restaurants.map(r=>r.id)).toEqual([11,22]);
  expect(result.restaurants[0].stores.map(s=>s.id)).toEqual([1101]);
  expect(result.restaurants[0].regions.map(r=>[Number(r.id),r.store_count])).toEqual([[111,0],[112,1]]);
  expect(result.restaurants[1].regions).toEqual(REGIONS[22]);
  const scopedRegionReads=mockQuery.mock.calls.filter(([sql])=>/WITH RECURSIVE visible_regions AS/.test(sql));
  expect(scopedRegionReads.map(([,params])=>[Number(params[0]),params[1]])).toEqual([[11,[1101]]]);
  expect(scopedRegionReads[0][0]).toContain('AND l.id = ANY($2::bigint[])');
  expect(mockQuery.mock.calls.filter(([sql])=>/WITH RECURSIVE tree AS/.test(sql)).map(([,params])=>Number(params[0]))).toEqual([22]);
});

test('all-store overview retains original region counts and all mode no-store restaurant is omitted only from user response', async () => {
  scope({11:{role:'owner'},22:{role:'owner'},33:{role:'owner'},44:{role:'owner'}});
  const result=await call('getOverview');
  expect(result.restaurants.map(r=>r.id)).toEqual([11,22,33]);
  expect(result.restaurants[0].regions).toEqual(REGIONS[11]);
  expect(result.restaurants[0].stores.map(s=>s.id)).toEqual([1101,1102,1103]);
});

test('an explicit empty or cross-restaurant store map never widens the trusted service scope', async () => {
  const options={brandId:7,from:'2026-01-01T00:00:00Z',to:'2026-02-01T00:00:00Z'};
  const empty=await brand.getStoreComparison(pool,{...options,restaurantScopes:new Map([[11,{mode:'assigned',location_ids:[]}],[22,{mode:'assigned',location_ids:[1101]}]])});
  expect(empty).toMatchObject({restaurants:[],ranked:[],totals:[],storeCount:0});
  expect(rollups).toEqual([]);
  const exact=await brand.getStoreComparison(pool,{...options,restaurantScopes:new Map([[11,{mode:'assigned',location_ids:[1101,2201]}]])});
  expect(exact.ranked.map(s=>[s.restaurantId,s.id])).toEqual([[11,1101]]);
  expect(exact.totals).toEqual([{currencyCode:'USD',netCollectedCents:1000},{currencyCode:'JPY',netCollectedCents:200}]);
  expect(rollups.every(call=>call.restaurant===11&&call.locations.length===1&&call.locations[0]===1101)).toBe(true);
});

test('unidentified native currency is not labeled USD and conversion fails closed without leaking others', async () => {
  unknownCurrency=true;
  const result=await call('getStoreComparison');
  expect(result.totals).toEqual([{currencyCode:'USD',netCollectedCents:1250},{currencyCode:'JPY',netCollectedCents:500},{currencyCode:null,netCollectedCents:31}]);
  expect(result.converted).toBeNull();
});

test('HQ franchise report computes all money only from permitted stores and does not expose agreement-wide accrual evidence', async()=>{
  const result=await call('getFranchiseReport');
  expect(result.view).toBe('hq');
  expect(result.stores.map(s=>[s.restaurantId,s.locationId])).toEqual([[11,1101],[22,2201]]);
  expect(result.agreements.map(a=>a.agreementId)).toEqual([AGREEMENT_A]);
  expect(result.totals).toMatchObject({
    salesByCurrency:[{currencyCode:'USD',amountCents:1250},{currencyCode:'JPY',amountCents:500}],salesConvertedCents:1750,
    royaltyByCurrency:[{currencyCode:'USD',amountCents:63},{currencyCode:'JPY',amountCents:25}],royaltyConvertedCents:88,
    marketingFeeByCurrency:[{currencyCode:'USD',amountCents:13},{currencyCode:'JPY',amountCents:5}],marketingFeeConvertedCents:18,
    initialFeesByCurrency:[{currencyCode:'USD',amountCents:500000}],initialFeesConvertedCents:500000,
  });
  expect(result.scope).toMatchObject({totalsScoped:true});
  expect(result.agreements[0]).toMatchObject({accrualStatus:null,accrualScope:'unavailable_for_store_scope',accruedRoyaltyByCurrency:null,failedAccrualCount:null,failedAmountCents:null,lastFailedAt:null});
  expect(result.stores.every(s=>!s.agreement.accrualStatus)).toBe(true);
  expect(mockQuery.mock.calls.some(([sql])=>/FROM franchise_royalty_failures|FROM platform_ledger/.test(sql))).toBe(false);
  expect(rollups.every(r=>r.locations.every(id=>[1101,2201].includes(id)))).toBe(true);
  expect(mockQuery.mock.calls.filter(([sql])=>/fla.location_id = \$1/.test(sql)).map(([,params])=>Number(params[0]))).toEqual([1101,2201]);
});

test('full HQ and trusted scheduled franchise reports preserve agreement-wide accrual and owner native totals',async()=>{
  scope({11:{role:'owner'},22:{role:'owner'},33:{role:'owner'},44:{role:'owner'}});
  const result=await call('getFranchiseReport');
  expect(result.stores.map(s=>s.locationId)).toEqual([1101,1102,1103,2201,3301]);
  expect(result.totals.salesByCurrency).toEqual([{currencyCode:'USD',amountCents:10250},{currencyCode:'JPY',amountCents:500},{currencyCode:'KWD',amountCents:7000}]);
  expect(result.totals.initialFeesByCurrency).toEqual([{currencyCode:'USD',amountCents:1400000},{currencyCode:'KWD',amountCents:700000}]);
  expect(result.agreements.find(a=>a.agreementId===AGREEMENT_A)).toMatchObject({accrualStatus:'failed',failedAccrualCount:99,failedAmountCents:90000,accruedRoyaltyByCurrency:[{currencyCode:'USD',amountCents:99999}]});
  const trusted=await franchiseService.getFranchiseReport(pool,{brandId:7,accessibleRestaurantIds:[11,22,33,44],from:'2026-01-01',to:'2026-02-01'});
  expect(trusted.totals).toEqual(result.totals);
  expect(trusted.agreements).toEqual(result.agreements);
});

test('franchisee fallback sees own mapped stores and own initial fee once, no hidden agreement fees or sales',async()=>{
  scope({});
  const result=await call('getFranchiseReport');
  expect(result.view).toBe('franchisee');
  expect(result.stores.map(s=>s.locationId)).toEqual([1101,1103,2201]);
  expect(result.agreements.map(a=>a.agreementId)).toEqual([AGREEMENT_A]);
  expect(result.totals.initialFeesByCurrency).toEqual([{currencyCode:'USD',amountCents:500000}]);
  expect(result.totals.salesByCurrency).toEqual([{currencyCode:'USD',amountCents:1250},{currencyCode:'JPY',amountCents:500}]);
  expect(result.agreements[0]).toMatchObject({accrualStatus:'failed',failedAccrualCount:99});
  expect(rollups.every(r=>r.locations.every(id=>[1101,1103,2201].includes(id)))).toBe(true);
  expect(result.scope).toMatchObject({totalsScoped:true});
});

test('empty HQ location scope stays HQ and does not fall back to owned franchise agreements or invent converted zero',async()=>{
  scope({11:{role:'manager',locations:[9999]}});
  const result=await call('getFranchiseReport');
  expect(result).toMatchObject({view:'hq',stores:[],agreements:[],unmappedStores:[],ambiguousStores:[],reportingCurrency:null,rateDate:null,rateSource:null,scope:{totalsScoped:true},totals:{salesByCurrency:[],salesConvertedCents:null,royaltyByCurrency:[],royaltyConvertedCents:null,marketingFeeByCurrency:[],marketingFeeConvertedCents:null,initialFeesByCurrency:[],initialFeesConvertedCents:null}});
  expect(rollups).toEqual([]);
  expect(mockQuery.mock.calls.some(([sql])=>/FROM franchise_applications fa|restaurant_fx_/.test(sql))).toBe(false);
});

test('all stores of one accessible concept do not imply full-brand agreement accrual access', async () => {
  scope({11:{role:'owner'}});
  const result = await call('getFranchiseReport');
  expect(result.view).toBe('hq');
  expect(result.stores.map(store=>store.locationId)).toEqual([1101,1102,1103]);
  expect(result.totals.salesByCurrency).toEqual([{currencyCode:'USD',amountCents:10000},{currencyCode:'JPY',amountCents:200}]);
  expect(result.agreements.every(agreement=>agreement.accrualStatus===null && agreement.accrualScope==='unavailable_for_store_scope')).toBe(true);
  expect(mockQuery.mock.calls.some(([sql])=>/FROM franchise_royalty_failures|FROM platform_ledger/.test(sql))).toBe(false);
  expect(rollups.every(read=>read.restaurant===11)).toBe(true);
});

test('caller with neither HQ permissions nor owned agreements receives the usual 404 without a money read', async () => {
  scope({});
  await expect(call('getFranchiseReport','fixture-outsider')).rejects.toMatchObject({statusCode:404,code:'brand_not_found'});
  expect(rollups).toEqual([]);
  expect(mockQuery.mock.calls.some(([sql])=>/FROM franchise_royalty_failures|FROM platform_ledger|restaurant_fx_/.test(sql))).toBe(false);
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const stripe = require('stripe');

const uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-qr-test-'));
process.env.LOCAL_UPLOAD_DIR = uploadRoot;
const { QR_UPLOAD_DIR } = require('../utils/qrCodeStorage');

jest.mock('../middleware/auth', () => ({authenticate(req, res, next) {
  req.user = {id: 'qr-test-owner', role: 'customer', membership_tier: req.get('x-test-tier') || 'pro'};
  next();
}}));
jest.mock('../services/access/accessService', () => ({ can: jest.fn().mockResolvedValue({ allowed: true, reason: 'grant' }) }));
jest.mock('../middleware/rateLimiter', () => ({generalLimiter: (_req, _res, next) => next()}));
jest.mock('../utils/logger', () => ({error: jest.fn(), warn: jest.fn()}));

const routes = require('../routes/qrCodes');
const access = require('../services/access/accessService');
const app = express();
app.use(express.json());
app.use('/api/qr-codes', routes);
app.use('/qr-codes', express.static(QR_UPLOAD_DIR, {fallthrough: false}));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=', 'base64');
const payload = {title:'Test QR', url:'https://example.com', dotColor:'#000000', backgroundColor:'#ffffff', dotStyle:'square', size:300, imageFormat:'png', imageData:`data:image/png;base64,${png.toString('base64')}`};

beforeEach(() => {
  resetMocks();
  access.can.mockReset();
  access.can.mockResolvedValue({ allowed: true, reason: 'grant' });
});
afterAll(() => {
  delete process.env.LOCAL_UPLOAD_DIR;
  fs.rmSync(uploadRoot, {recursive: true, force: true});
});

test('saved PNG is served from the upload volume and can be downloaded and deleted', async () => {
  let saved;
  mockQuery.mockImplementation(async (sql, values) => {
    if (/INSERT INTO qr_codes /.test(sql)) {
      saved = {id:'42', user_id:values[0], title:values[1], image_url:values[8], image_format:values[9]};
      return {rows:[saved]};
    }
    if (/SELECT \* FROM qr_codes/.test(sql) || /DELETE FROM qr_codes/.test(sql)) {
      return {rows: values[0] === '42' && values[1] === 'qr-test-owner' ? [saved] : []};
    }
    return {rows:[]};
  });
  const created = await request(app).post('/api/qr-codes').send(payload).expect(201);
  const url = created.body.data.image_url;
  const image = await request(app).get(url).expect(200).expect('Content-Type', /image\/png/);
  expect(image.body).toEqual(png);
  expect(fs.existsSync(path.join(uploadRoot, 'qr-codes', path.basename(url)))).toBe(true);
  await request(app).post('/api/qr-codes/42/download?format=png').expect(200);
  await request(app).get('/api/qr-codes/99').expect(404);
  await request(app).delete('/api/qr-codes/42').expect(200);
  await request(app).get(url).expect(404);
});

test('updates use the QR ID and current owner in the correct SQL positions', async () => {
  mockQuery.mockImplementation(async (_sql, values) => ({rows:
    values[0] === '42' && values[1] === 'qr-test-owner' ? [{id:'42', title:values[2]}] : []}));
  const response = await request(app).put('/api/qr-codes/42').send({title:'Updated'}).expect(200);
  expect(response.body.data.title).toBe('Updated');
});

test('image write failure returns an error instead of reporting a successful save', async () => {
  const write = jest.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('test write failure'));
  try {
    await request(app).post('/api/qr-codes').send(payload).expect(500);
    expect(mockQuery).not.toHaveBeenCalled();
  } finally {write.mockRestore();}
});

test('free customers remain blocked by the Pro entitlement gate', async () => {
  await request(app).post('/api/qr-codes').set('x-test-tier', 'free').send(payload).expect(403);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('a Pro account without projected helper access cannot bypass the API gate', async () => {
  access.can.mockResolvedValueOnce({ allowed: false, reason: 'not_granted' });
  const response = await request(app).post('/api/qr-codes').send(payload);
  expect(response.status).toBe(403);
  expect(response.body).toMatchObject({ code: 'access_required', capability: 'helper.offer_services' });
  expect(mockQuery).not.toHaveBeenCalled();
});

test('operational templates persist searchable workspace metadata with the QR', async () => {
  let insertValues;
  mockQuery.mockImplementation(async (sql, values) => {
    if (/INSERT INTO qr_codes /.test(sql)) {
      insertValues = values;
      return { rows: [{ id: '43', workspace: values[10], template_key: values[11], label_data: values[12] }] };
    }
    return { rows: [] };
  });

  const response = await request(app).post('/api/qr-codes').send({
    ...payload,
    title: 'Dock Door 07',
    url: 'OXSTEED-LABEL\nTYPE=dock-door\nDOOR=07',
    workspace: 'warehouse',
    templateKey: 'dock-door',
    labelData: { site: 'Dayton DC', door: '07', direction: 'Receiving' },
    codeType: 'code128',
  }).expect(201);

  expect(response.body.data.workspace).toBe('warehouse');
  expect(insertValues.slice(10)).toEqual([
    'warehouse',
    'dock-door',
    { site: 'Dayton DC', door: '07', direction: 'Receiving' },
    'code128',
  ]);
});

test('barcode code types are validated before saving', async () => {
  await request(app).post('/api/qr-codes').send({ ...payload, codeType: 'unsupported' }).expect(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

const qrKey='a'.repeat(64);
const expectedPrice=(amountCents=100,policyVersion=0)=>({amountCents,currency:'usd',policyVersion});
function exportFixture({reviewed=null}={}){
 let row=null,policy=reviewed;
 const sessions=new Map(),attempts=new Map();
 const stripeApi=stripe.__mockInstance.checkout.sessions;
 stripeApi.create.mockReset();stripeApi.retrieve.mockReset();
 stripeApi.create.mockImplementation(async (body,{idempotencyKey})=>{
  if(attempts.has(idempotencyKey))return attempts.get(idempotencyKey);
  const session={id:'cs_'+(attempts.size+1),url:'https://checkout.stripe.test/'+(attempts.size+1),mode:'payment',status:'open',payment_status:'unpaid',
   currency:body.line_items[0].price_data.currency,amount_total:body.line_items[0].price_data.unit_amount,metadata:body.metadata};
  attempts.set(idempotencyKey,session);sessions.set(session.id,session);return session;
 });
 stripeApi.retrieve.mockImplementation(async id=>{if(!sessions.has(id))throw Error('missing provider session');return sessions.get(id);});
 mockQuery.mockImplementation(async (sql,args)=>{
  if(sql.includes('pricing_operational_policies'))return {rows:policy?[{revision:policy.version,terms:policy.terms}]:[]};
  if(sql.includes(' AS live FROM qr_export_purchases'))return {rows:row&&row.id===args[0]&&row.checkout_attempt_id===args[1]&&!row.stripe_checkout_session_id?[{live:true}]:[]};
  if(sql.includes('SELECT')&&sql.includes('FROM qr_export_purchases'))return {rows:row&&row.user_id===args[0]&&row.qr_key===args[1]?[{...row}]:[]};
  if(sql.includes('INSERT INTO qr_export_purchases')){
   if(!row)row={id:'1',user_id:args[0],qr_key:args[1],format:args[2],amount_cents:args[3],currency:args[4],policy_version:args[5],checkout_attempt_id:args[6],checkout_attempt_started_at:new Date(),status:'pending',stripe_checkout_session_id:null};
   return {rows:[]};
  }
  if(sql.includes('SET stripe_checkout_session_id=$3')){
   if(row&&row.checkout_attempt_id===args[3]&&!row.stripe_checkout_session_id)row.stripe_checkout_session_id=args[2];
   return {rows:[{...row}]};
  }
  if(sql.includes('SET stripe_checkout_session_id=NULL')){
   if(row.status==='pending'&&row.stripe_checkout_session_id===args[3]){row.stripe_checkout_session_id=null;row.checkout_attempt_id=args[2];return{rows:[{...row}]};}
   return{rows:[]};
  }
  if(sql.includes("SET status='paid'")){
   if(row.status==='pending'&&row.stripe_checkout_session_id===args[3]){row.status='paid';row.stripe_payment_intent_id=args[2];return {rows:[{...row}]};}
   return {rows:[]};
  }
  return {rows:[]};
 });
 return {get row(){return row;},sessions,attempts,stripeApi,setPolicy:p=>{policy=p;}};
}
const quote=body=>request(app).post('/api/qr-codes/export-checkout/quote').send(body);
const checkout=body=>request(app).post('/api/qr-codes/export-checkout').send(body);
const verify=body=>request(app).post('/api/qr-codes/export-checkout/verify').send(body);
const baseline=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
afterEach(()=>{if(baseline===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=baseline;});
test('legacy $1 quote and durable checkout pin original exact terms before Stripe',async()=>{
 delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 const f=exportFixture(),input={qrKey,format:'promo-png'};
 const response=await quote(input).expect(200);expect(response.body.data).toMatchObject(expectedPrice());
 expect(f.stripeApi.create).not.toHaveBeenCalled();
 const paid=await checkout({...input,expectedPrice:expectedPrice()}).expect(200);
 expect(paid.body.data).toMatchObject({...expectedPrice(),url:'https://checkout.stripe.test/1'});
 expect(f.row).toMatchObject({amount_cents:100,policy_version:0,format:'promo-png',stripe_checkout_session_id:'cs_1'});
 expect(f.stripeApi.create).toHaveBeenCalledWith(expect.objectContaining({line_items:[expect.objectContaining({price_data:expect.objectContaining({unit_amount:100,currency:'usd'})})]}),{idempotencyKey:'qr-export:'+f.row.checkout_attempt_id});
});
test('reviewed format quote, price mismatch, lost response, policy change and exact paid replay never reprice',async()=>{
 process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 const price=version=>({version,terms:{png:110,svg:250,promoPng:300,promoSvg:450}});
 const f=exportFixture({reviewed:price(7)}),input={qrKey,format:'svg'};
 expect((await quote(input).expect(200)).body.data).toMatchObject(expectedPrice(250,7));
 await checkout({...input,expectedPrice:expectedPrice()}).expect(409);expect(f.row).toBeNull();
 const create=f.stripeApi.create.getMockImplementation();
 f.stripeApi.create.mockImplementationOnce(async(...args)=>{await create(...args);throw Error('synthetic lost provider response');});
 await checkout({...input,expectedPrice:expectedPrice(250,7)}).expect(500);
 expect(f.row).toMatchObject({amount_cents:250,policy_version:7,stripe_checkout_session_id:null});
 f.setPolicy({version:8,terms:{...price(8).terms,svg:900}});
 expect((await quote(input).expect(200)).body.data).toMatchObject(expectedPrice(250,7));
 const resumed=(await checkout({...input,expectedPrice:expectedPrice(250,7)}).expect(200)).body.data;
 expect(resumed).toMatchObject(expectedPrice(250,7));expect(f.attempts.size).toBe(1);
 const provider=f.sessions.get(resumed.sessionId);provider.status='complete';provider.payment_status='paid';provider.payment_intent='pi_test';
 provider.amount_total=251;await verify({qrKey,sessionId:provider.id}).expect(403);expect(f.row.status).toBe('pending');
 provider.amount_total=250;provider.metadata.userId='someone-else';
 await verify({qrKey,sessionId:provider.id}).expect(403);expect(f.row.status).toBe('pending');
 provider.metadata.userId='qr-test-owner';
 expect((await checkout({...input,expectedPrice:expectedPrice(250,7)}).expect(200)).body.data).toMatchObject({paid:true,...expectedPrice(250,7)});
 expect((await verify({qrKey,sessionId:provider.id}).expect(200)).body.data).toMatchObject({paid:true,...expectedPrice(250,7)});
 expect((await quote(input).expect(200)).body.data).toMatchObject({paid:true,...expectedPrice(250,7)});
 expect(f.attempts.size).toBe(1);
});
test('only a verified expired unpaid session rotates attempt; same pinned price, no stale duplicate',async()=>{
 const f=exportFixture(),input={qrKey,format:'png',expectedPrice:expectedPrice()};
 await checkout(input).expect(200);const first=f.row.checkout_attempt_id;
 f.sessions.get('cs_1').url=null;await checkout(input).expect(503);expect(f.attempts.size).toBe(1);
 f.sessions.get('cs_1').status='expired';
 await checkout(input).expect(200);expect(f.row.checkout_attempt_id).not.toBe(first);expect(f.row.amount_cents).toBe(100);
 await verify({qrKey,sessionId:'cs_1'}).expect(403);expect(f.attempts.size).toBe(2);
});
test('missing checkout URL binds provider evidence but never returns usable checkout or creates duplicates',async()=>{
 const f=exportFixture(),input={qrKey,format:'promo-png',expectedPrice:expectedPrice()},create=f.stripeApi.create.getMockImplementation();
 f.stripeApi.create.mockImplementationOnce(async(...args)=>{const session=await create(...args);session.url=null;return session;});
 await checkout(input).expect(503);expect(f.row.stripe_checkout_session_id).toBe('cs_1');
 await checkout(input).expect(503);expect(f.attempts.size).toBe(1);
});
test('foreign session is rejected before querying provider; no price or refund mutation',async()=>{
 const f=exportFixture();
 await verify({qrKey,sessionId:'cs_foreign'}).expect(403);expect(f.stripeApi.retrieve).not.toHaveBeenCalled();
});

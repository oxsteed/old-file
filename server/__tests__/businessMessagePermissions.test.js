'use strict';
// These older tests isolate existing thread/attachment SQL; the new action scope is covered by its real SQL suite.
jest.mock('../services/businessTeamMessageActions',()=>({...jest.requireActual('../services/businessTeamMessageActions'),readActions:jest.fn().mockResolvedValue({canWrite:false,allowed:[],rows:[]})}));

jest.mock('../utils/storage',()=>({ uploadFile: jest.fn(), getSignedDownloadUrl: jest.fn() }));
jest.mock('../services/businessConversationSync',()=>({...jest.requireActual('../services/businessConversationSync'),ensureLegacyConversationLink: jest.fn()}));
const { requireBusinessMessageAccess } = require('../middleware/requireBusinessMessageAccess');
const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/businessMessagingController');
const storage = require('../utils/storage');
const self = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
function grant(permissions, action='view', role='employee') {
  const req = { user:{id:self},business:{id:4},businessRole:role,permissions:new Set(['business.view',...permissions]),
    params:{businessId:'4',conversationId:'7'},query:{},body:{},headers:{},get:()=>undefined };
  const res = { set:jest.fn(),status:jest.fn().mockReturnThis(),json:jest.fn() },next=jest.fn();
  requireBusinessMessageAccess(action)(req,res,next);
  return {req,res,next};
}
beforeEach(()=>{resetMocks();jest.clearAllMocks();});
test('role names and reply permission do not bypass revoked read permissions',()=>{
  for(const role of ['owner','manager','representative','employee']) {
    const f=grant(['messages.reply'],'reply',role);
    expect(f.res.status).toHaveBeenCalledWith(403);expect(f.next).not.toHaveBeenCalled();
  }
});
test('assignment administration requires its explicit permission and business-wide visibility',()=>{
  expect(grant(['messages.view_assigned','messages.assign_threads'],'assign','manager').res.status).toHaveBeenCalledWith(403);
  expect(grant(['messages.view_all'],'assign','manager').res.status).toHaveBeenCalledWith(403);
  expect(grant(['messages.view_all','messages.assign_threads'],'assign','manager').next).toHaveBeenCalledTimes(1);
});
test('list and total scope private customer threads while retaining shared team channels',async()=>{
  const f=grant(['messages.view_assigned']);
  mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{count:'0'}]});
  await controller.getConversations(f.req,f.res,jest.fn());
  const [list,total]=mockQuery.mock.calls;
  expect(list[0]).toContain('bc.assigned_to_user_id = $3::uuid');
  expect(list[0]).toContain("bc.conversation_type = 'team'");
  expect(list[1].slice(0,3)).toEqual(['4',self,self]);
  expect(total[0]).toContain('business_conversations.assigned_to_user_id = $2::uuid');
  expect(total[1]).toEqual(['4',self]);
  expect(f.res.json.mock.calls[0][0]).toMatchObject({total:0,permissions:{all:false,canReply:false}});
});
test('business inbox list and count apply the same literal search within the assignment scope',async()=>{
  const f=grant(['messages.view_assigned']);
  f.req.query={search:'20%_off\\today'};
  mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{count:'0'}]});
  await controller.getConversations(f.req,f.res,jest.fn());
  const [list,total]=mockQuery.mock.calls;
  expect(list[1]).toEqual(['4',self,'%20\\%\\_off\\\\today%',self,50,0]);
  expect(total[1]).toEqual(['4','%20\\%\\_off\\\\today%',self]);
  for(const [sql] of [list,total])expect(sql).toContain("ESCAPE '\\'");
});
test.each(['getConversation','sendMessage','uploadAttachment'])('%s refuses an inaccessible thread before storage or message writes',async method=>{
  const f=grant(['messages.view_assigned','messages.reply'],method==='getConversation'?'view':'reply');
  f.req.body={content:'Synthetic reply'};
  f.req.file={buffer:Buffer.from('synthetic'),originalname:'synthetic.txt',mimetype:'text/plain',size:9};
  mockQuery.mockResolvedValue({rows:[]});
  const next=jest.fn();await controller[method](f.req,f.res,next);
  expect(next.mock.calls[0][0].statusCode).toBe(404);
  const [sql,params]=mockQuery.mock.calls[0];
  expect(sql).toContain('business_conversations.assigned_to_user_id = $3::uuid');
  expect(params).toEqual(['7','4',self]);
  if(method==='sendMessage')expect(sql).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls.some(([statement])=>/^\s*(INSERT|UPDATE|DELETE)/.test(statement))).toBe(false);
  expect(storage.uploadFile).not.toHaveBeenCalled();
});
test('new assigned-scope conversations belong to the authenticated creator, ignoring body assignment',async()=>{
  const f=grant(['messages.view_assigned','messages.reply'],'create');
  f.req.body={conversation_type:'customer',customer_email:'synthetic@example.test',assigned_to_user_id:other};
  mockQuery.mockResolvedValue({rows:[{id:7,assigned_to_user_id:self}]});
  await controller.createConversation(f.req,f.res,jest.fn());
  const [sql,params]=mockQuery.mock.calls[0];
  expect(sql).toContain('assigned_to_user_id, assigned_at');
  expect(params.at(-1)).toBe(self);
  expect(f.res.status).toHaveBeenCalledWith(201);
});
test.each(['archiveConversation','restoreConversation'])('%s authorizes the mutation in its UPDATE predicate',async method=>{
  const f=grant(['messages.view_assigned','messages.reply'],'reply');
  mockQuery.mockResolvedValue({rows:[]});const next=jest.fn();
  await controller[method](f.req,f.res,next);
  expect(next.mock.calls[0][0].statusCode).toBe(404);
  const [sql,params]=mockQuery.mock.calls[0];
  expect(sql).toContain('business_conversations.assigned_to_user_id = $3::uuid');
  expect(params).toEqual(['7','4',self]);
});
test('message windows recheck scope for content and receipts, returning the newest page in reading order',async()=>{
  const f=grant(['messages.view_assigned']);f.req.query={limit:'99999',offset:'-1'};
  mockQuery.mockResolvedValueOnce({rows:[{id:7,conversation_type:'team',legacy_conversation_id:'synthetic'}]})
    .mockResolvedValueOnce({rows:[{id:2,attachments:[]},{id:1,attachments:[]}]});
  const next=jest.fn();await controller.getConversation(f.req,f.res,next);
  expect(next).not.toHaveBeenCalled();
  const [sql,params]=mockQuery.mock.calls[1];
  expect(sql).toContain('WITH allowed_conversation AS');
  expect(sql).toContain('business_id = $5');
  expect(sql).toContain('business_conversations.assigned_to_user_id = $6::uuid');
  expect(sql).toContain('bm.conversation_id IN (SELECT id FROM allowed_conversation)');
  expect(sql).toContain('ORDER BY bm.created_at DESC, bm.id DESC');
  expect(params).toEqual(['7',100,0,self,'4',self]);
  expect(f.res.json.mock.calls[0][0].messages.map(m=>m.id)).toEqual([1,2]);
});
test('all business messaging HTTP routes register their fine permission gate',()=>{
  const router=require('../routes/businessOperations');
  const routes=router.stack.filter(layer=>layer.route?.path.includes('/messages'));
  // Four team actions and two restaurant inbox actions augment the prior routes.
  expect(routes).toHaveLength(18);
  for (const [suffix, action] of [['/unread-count','view'], ['/restaurants/:restaurantId/orders/:orderId','reply']]) {
    const route = routes.find(layer => layer.route.path === '/:businessId/messages' + suffix).route;
    expect(route.stack.some(layer => layer.handle.messagePermissionGate === action)).toBe(true);
  }
  for(const {route}of routes){
    const handlers=route.stack.map(layer=>layer.handle);
    const business=handlers.findIndex(handler=>handler.scopeGate?.kind==='business');
    const fine=handlers.findIndex(handler=>handler.messagePermissionGate);
    expect(business).toBeGreaterThan(-1);expect(fine).toBeGreaterThan(business);
  }
});

// Route mocked SQL by its actual scope rather than relying on query count:
// linked-read reconciliation must first recheck the assigned business row
// and exact canonical conversation; no order rail can bypass that check.
function linkedCustomerQueries({orders=false}={}){
  const {routeQueries}=require('./helpers/sqlRouter');
  return routeQueries(mockQuery,[
    [/SELECT \* FROM business_conversations WHERE id = \$1 AND business_id = \$2/,
     {rows:[{id:'7',conversation_type:'customer',customer_id:other,legacy_conversation_id:'one'}]}],
    [/SELECT id FROM business_conversations WHERE id=\$1 AND business_id=\$2.*FOR UPDATE/,{rows:[{id:'7'}]}],
    [/FROM business_conversations bc JOIN conversations c/,{rows:[{id:'7',legacy_conversation_id:'one',primary_id:'one'}]}],
    [/FROM messages m\s+WHERE m.conversation_id=/,{rows:[]}],
    [/WITH allowed_conversation/,{rows:[]}],
    [/FROM food_orders/, {rows:orders?[{id:'order',status:'ready',fulfillment_type:'pickup',has_pickup_code:true,queue_number:null,total_cents:null}]:[]}],
    [/FROM food_order_items/,{rows:[{item_name:'Fixture',quantity:1,line_total_cents:null}]}],
  ]);
}
test('message permission alone does not disclose merchant orders', async () => {
  const f=grant(['messages.view_assigned']);
  const calls=linkedCustomerQueries();
  const next=jest.fn();await controller.getConversation(f.req,f.res,next);
  expect(next).not.toHaveBeenCalled();
  const scope=calls.find(c=>c.sql.includes('FOR UPDATE')&&c.sql.includes('business_conversations'));
  expect(scope.params).toEqual(['7','4',self]);
  expect(scope.sql).toContain('assigned_to_user_id');
  expect(f.res.json.mock.calls[0][0].reconciliation).toMatchObject({eligible:true,examined:0,recovered:0});
  expect(f.res.json.mock.calls[0][0].order_rail).toBeNull();
  expect(calls.some(c=>c.sql.includes('FROM food_orders'))).toBe(false);
});

test('merchant order query keeps the store and assignment scope and never selects a raw pickup code', async () => {
  const f=grant(['messages.view_assigned','orders.view']);
  const calls=linkedCustomerQueries({orders:true});
  const next=jest.fn();await controller.getConversation(f.req,f.res,next);
  expect(next).not.toHaveBeenCalled();
  const {sql,params:args}=calls.find(c=>c.sql.includes('FROM food_orders'));
  expect(sql).toContain('restaurant_location_memberships');
  expect(sql).toContain('assigned_to_user_id');
  expect(sql).not.toMatch(/fo\.pickup_code\s*,/);
  expect(args.slice(0,2)).toEqual(['4',other]);
  expect(f.res.json.mock.calls[0][0].order_rail.order).toMatchObject({
    totalCents:null,queueNumber:null,pickupCodeState:'pending',items:[{lineTotalCents:null}],
  });
});

test('background refresh cannot advance the workspace receipt', async () => {
  const f = grant(['messages.view_all']);
  f.req.query = { markRead: 'false' };
  mockQuery.mockResolvedValueOnce({ rows: [{ id: '7', conversation_type: 'team' }] }).mockResolvedValue({ rows: [] });
  await controller.getConversation(f.req, f.res, jest.fn());
  expect(mockQuery.mock.calls[1][0]).not.toContain('INSERT INTO business_conversation_participants');
});

test.each(['another-author', 'different-content', 'deleted'])('a conflicting business retry fails closed: %s', async scenario => {
  const f = grant(['messages.view_all', 'messages.reply'], 'reply');
  f.req.body = { content: 'Fixture', clientMessageId: '22222222-2222-4222-8222-222222222222' };
  mockQuery.mockResolvedValueOnce({ rows: [{ id: '7', conversation_type: 'team' }] })
    .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{
      id: 'message', sender_id: scenario === 'another-author' ? other : self,
      content: scenario === 'different-content' ? 'Different' : 'Fixture',
      deleted_at: scenario === 'deleted' ? '2026-01-01' : null, message_type: 'text',
    }] });
  const next = jest.fn();
  await controller.sendMessage(f.req, f.res, next);
  expect(next.mock.calls[0]?.[0]?.statusCode).toBe(409);
  expect(f.res.json).not.toHaveBeenCalled();
});

const fileLeaf = 'a'.repeat(32) + '.pdf';
const teamFolder = 'business-message-attachments/b-4/c-7';
test.each([
  'business-message-attachments/b-5/c-7/' + fileLeaf,
  'business-message-attachments/b-4/c-8/' + fileLeaf,
  teamFolder + '/../c-8/' + fileLeaf,
  teamFolder + '/%2e%2e/' + fileLeaf,
  'other-files/' + fileLeaf,
  '',
])('business messages reject an attachment outside the upload scope (%s)', async key => {
  const f = grant(['messages.view_all', 'messages.reply'], 'reply');
  mockQuery.mockResolvedValueOnce({ rows: [{ id: '7', conversation_type: 'team' }] }).mockResolvedValue({ rows: [] });
  f.req.body = { content: 'Fixture', attachments: [{ file_url: 'private://' + key, file_key: key, file_name: 'test.pdf' }] };
  const next = jest.fn();
  await controller.sendMessage(f.req, f.res, next);
  expect(next.mock.calls[0]?.[0]?.statusCode).toBe(400);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO business_messages'))).toBe(false);
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});

test.each(['getConversation', 'listConversationAttachments'])('%s only signs keys from this workspace and thread', async method => {
  const f = grant(['messages.view_all']);
  const files = [teamFolder + '/' + fileLeaf, 'private-order-files/' + fileLeaf, teamFolder + '/../' + fileLeaf]
    .map(key => ({ file_url: 'private://' + key, file_name: 'receipt.pdf' }));
  mockQuery.mockResolvedValueOnce({ rows: [{ id: '7', conversation_type: 'team' }] })
    .mockResolvedValueOnce({ rows: method === 'getConversation' ? [{ attachments: files }] : files });
  storage.getSignedDownloadUrl.mockResolvedValue('https://fixture.invalid/receipt');
  const next = jest.fn();
  await controller[method](f.req, f.res, next);
  expect(next).not.toHaveBeenCalled();
  expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(1);
  expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith(teamFolder + '/' + fileLeaf, 3600);
  expect(JSON.stringify(f.res.json.mock.calls)).not.toContain('private://');
});

describe('restaurant inbox', () => {
  const inbox = require('../controllers/restaurantInboxController');
  const thread = { id:'thread', business_id:4, customer_id:other, legacy_conversation_id:'channel',
    assigned_to_user_id:self, status:'active', conversation_type:'customer' };
  const setupOrder = (overrides = {}, all = false) => {
    const f = grant(['orders.view','messages.reply',all ? 'messages.view_all' : 'messages.view_assigned'],'reply');
    f.req.params = { businessId:'4', restaurantId:'8', orderId:'19' };
    f.req.body = { customerId:self };
    f.next.mockClear();
    mockQuery.mockImplementation(async (sql, params) => {
      if (sql.includes('FROM restaurant_location_memberships')) return {rows:[{location_id:7}]};
      if (sql.includes('FROM food_orders')) {
        expect(params).toEqual(['19','8',4,self,[7]]);
        expect(sql).toContain('fo.location_id = ANY');
        return {rows:[{customer_id:other,owner_id:'owner'}]};
      }
      if (sql.includes('pg_advisory_xact_lock')) return {rows:[]};
      if (sql.includes('FROM conversations')) {
        expect(params).toEqual([other,'owner',4]);
        return {rows:[{id:'channel',status:'active'}]};
      }
      if (sql.includes('FROM business_conversations')) return {rows:[{...thread,...overrides}]};
      throw new Error('Unexpected write');
    });
    return f;
  };
  test('only resolves the assigned existing customer link from the scoped order',async()=>{
    const {req,res,next}=setupOrder();
    await inbox.openOrder(req,res,next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({businessId:4,orderId:'19',conversationId:'thread'});
  });
  test.each([{assigned_to_user_id:other},{business_id:8},{status:'archived'},{status:'spam'},
    {legacy_conversation_id:null},{customer_id:self},{conversation_type:'team'}])('rejects unsafe link %j',async overrides=>{
    const {req,res,next}=setupOrder(overrides);
    await inbox.openOrder(req,res,next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'order_conversation_unavailable'}));
    expect(res.json).not.toHaveBeenCalled();
  });
  test('first contact reuses both links on retry without sending a message',async()=>{
    const {req,res,next}=setupOrder({}, true);
    let channel = null, link = null;
    mockQuery.mockImplementation(async sql=>{
      if (sql.includes('FROM restaurant_location_memberships')) return {rows:[]};
      if (sql.includes('FROM food_orders')) return {rows:[{customer_id:other,owner_id:'owner'}]};
      if (sql.includes('pg_advisory_xact_lock')) return {rows:[]};
      if (sql.includes('FROM conversations')) return {rows:channel?[channel]:[]};
      if (sql.includes('INSERT INTO conversations')) {
        channel = {id:'channel',status:'active'};
        return {rows:[channel]};
      }
      if (sql.includes('FROM business_conversations')) return {rows:link?[link]:[]};
      if (sql.includes('INSERT INTO business_conversations')) {
        link = thread;
        return {rows:[link]};
      }
      throw new Error('Unexpected order messaging query');
    });
    await inbox.openOrder(req,res,next);
    await inbox.openOrder(req,res,next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledTimes(2);
    expect(res.json).toHaveBeenLastCalledWith({businessId:4,orderId:'19',conversationId:'thread'});
    const writes = mockQuery.mock.calls.filter(([sql])=>sql.includes('INSERT INTO'));
    expect(writes).toHaveLength(2);
    expect(writes[0][1]).toEqual([other,'owner',4]);
    expect(writes[1][1][7]).toBe('channel');
  });
  test('reply rights alone cannot resolve an order',async()=>{
    const {req,res,next}=setupOrder();
    req.permissions.delete('orders.view');
    await inbox.openOrder(req,res,next);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
  test('unread count includes guest cursors and applies assignment scope before counting',async()=>{
    const {req,res,next}=grant(['messages.view_assigned']);
    mockQuery.mockResolvedValueOnce({rows:[{unread:'12'}]});
    await inbox.unread(req,res,next);
    expect(res.json).toHaveBeenCalledWith({businessId:4,unread:12});
    const [sql,args]=mockQuery.mock.calls[0];
    expect(args).toEqual([4,self,self]);
    expect(sql).toContain('bc.assigned_to_user_id = $3');
    expect(sql).toContain('g.claimed_user_id IS NULL');
    expect(sql).toContain('r.last_read_message_id');
    expect(sql).not.toContain('LIMIT 50');
  });
});

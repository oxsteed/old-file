'use strict';

// Disposable in-memory SQL. Never connect to the application's database.
jest.unmock('../utils/transaction');
jest.mock('../utils/storage', () => ({ getSignedDownloadUrl: jest.fn(async () => 'https://fixture.invalid/download') }));
jest.mock('../services/messageNotificationService', () => ({ enqueueMessageNotifications: jest.fn() }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));
const { mockQuery, resetMocks } = require('./setup');
const socket = require('../services/socketService');
const { enqueueMessageNotifications } = require('../services/messageNotificationService');
const { sendNotification } = require('../services/notificationService');
const controller = require('../controllers/businessMessagingController');
const { ensureBusinessConversation, mirrorMessage } = require('../services/businessConversationSync');
const { requireBusinessMessageAccess } = require('../middleware/requireBusinessMessageAccess');
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [owner, customer, agent, stranger, thread, linked, requestId] = [1,2,3,4,5,6,7].map(uuid);
const mod = process.env.PGLITE_MODULE;
const fs=require('node:fs'),path=require('node:path');
const ring=require('../utils/encryptionKeyring'),primary=require('../security/primaryMessageContentEncryption');
const scope=require('../services/conversationSendPolicy');

(mod ? test : test.skip)('merchant reply commits once to the correct customer, rolls back on failure and limits notification audience', async () => {
  resetMocks();
  const { PGlite } = require(mod);
  const pg = new PGlite();
  // This actual linked-customer fixture is in the selected first-copy
  // scope, not a legacy bypass. Use existing schema and isolated keys.
  expect(scope.STAGE_CANONICAL_PRIMARY_TEXT).toBe(true);
  expect(primary.STAGE_PRIMARY_MESSAGES).toBe(false);
  const saved=Object.fromEntries(['OXSTEED_KEK','OXSTEED_DEK_KEYRING'].map(k=>[k,process.env[k]]));
  const kek='a7'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'hubfixture'}))};
  Object.assign(process.env,env);
  const sql = [];
  const query = (q, args) => { sql.push(q); return pg.query(q, args); };
  mockQuery.mockImplementation(query);
  require('pg').Pool.mockConnect.mockImplementation(async () => ({ query, release() {} }));
  const deliveries = [];
  socket.broadcastToUser.mockImplementation((id, event) => deliveries.push([id, event, sql.at(-1)]));
  const send = async (id = requestId, content = 'Ready for pickup', attachments = []) => {
    const req = { business: { id: 4 }, user: { id: agent }, params: { businessId: '4', conversationId: thread },
      permissions: new Set(['business.view','messages.view_assigned','messages.reply']),
      body: { content, clientMessageId: id, attachments }, get: () => undefined };
    const res = { set: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() };
    const next = jest.fn();
    requireBusinessMessageAccess('reply')(req, res, next);
    expect(next).toHaveBeenCalledWith();
    const error = jest.fn();
    await controller.sendMessage(req, res, error);
    await new Promise(resolve => setImmediate(resolve));
    return error.mock.calls[0]?.[0]?.statusCode ?? res.status.mock.calls[0]?.[0];
  };
  try {
    await pg.exec(`
      CREATE TABLE users(id uuid PRIMARY KEY, first_name text, last_name text, deleted_at timestamptz,
        pseudonymized_at timestamptz,deletion_finalized_at timestamptz,is_active boolean DEFAULT true);
      INSERT INTO users(id) VALUES ('${owner}'), ('${customer}'), ('${agent}'), ('${stranger}');
      CREATE TABLE businesses(id int PRIMARY KEY, user_id uuid, is_active bool, business_name text,
        deleted_at timestamptz,is_hidden_by_admin boolean DEFAULT false);
      INSERT INTO businesses VALUES (4,'${owner}',true,'Synthetic Shop');
      CREATE TABLE business_members(id int, business_id int, member_id uuid, status text, role text, access_valid_until timestamptz, expires_at timestamptz);
      INSERT INTO business_members VALUES (1,4,'${agent}','active','staff',null,null),(2,4,'${stranger}','active','staff',null,null);
      CREATE TABLE team_roles(id int, code text);
      CREATE TABLE team_permissions(id int, code text);
      CREATE TABLE team_role_permissions(role_id int, permission_id int, allow bool);
      CREATE TABLE membership_permission_overrides(membership_id int,permission_id int,effect text,expires_at timestamptz);
      INSERT INTO team_roles VALUES (1,'staff');
      INSERT INTO team_permissions VALUES (1,'business.view'),(2,'messages.view_assigned'),(3,'messages.reply');
      INSERT INTO team_role_permissions VALUES (1,1,true),(1,2,true),(1,3,true);
      CREATE TABLE user_blocks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),blocker_id uuid,blocked_id uuid,created_at timestamptz DEFAULT now());
      CREATE TABLE conversations(id uuid PRIMARY KEY, customer_id uuid, helper_id uuid, business_id int, job_id uuid, status text,
        archived_at timestamptz, last_message_at timestamptz, updated_at timestamptz, archived_by uuid);
      INSERT INTO conversations VALUES ('${linked}','${customer}','${owner}',4,null,'active');
      CREATE TABLE business_conversations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid, business_id int, conversation_type text,
        status text, legacy_conversation_id uuid, assigned_to_user_id uuid, last_message_at timestamptz,
        customer_name text, customer_email text, customer_phone text, created_by_id uuid, subject text, updated_at timestamptz);
      INSERT INTO business_conversations VALUES ('${thread}','${customer}',4,'customer','active','${linked}','${agent}');
      CREATE TABLE messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid, sender_id uuid, content text,
        message_type text, attachments jsonb, metadata jsonb, client_message_id uuid, reply_to_message_id uuid, deleted_at timestamptz,edited_at timestamptz,
        UNIQUE(conversation_id,client_message_id));
      CREATE TABLE business_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid, sender_id uuid,
        sender_name text, sender_email text, sender_type text, content text, message_type text, client_message_id uuid,
        created_at timestamptz DEFAULT now(), legacy_message_id uuid REFERENCES messages,
        deleted_at timestamptz, UNIQUE(conversation_id,client_message_id));
      CREATE TABLE business_message_attachments(id serial, message_id uuid,file_name text,file_url text,file_size_bytes bigint,file_type text,
        created_at timestamptz DEFAULT now());
      CREATE TABLE business_conversation_participants(conversation_id uuid, user_id uuid, last_read_message_id uuid, last_read_at timestamptz,
        UNIQUE(conversation_id,user_id));
      CREATE TABLE restaurant_location_memberships(membership_id int,restaurant_id int,location_id int,status text);
      INSERT INTO restaurant_location_memberships VALUES (1,10,11,'active');
      CREATE TABLE food_orders(id int, business_id int, restaurant_id int, location_id int, customer_id uuid,
        status text, fulfillment_type text DEFAULT 'pickup', payment_status text, total_cents bigint, currency_code text,
        queue_number int, promised_at timestamptz, pickup_code text DEFAULT 'synthetic-code', pickup_code_verified_at timestamptz,
        created_at timestamptz DEFAULT now());
      INSERT INTO food_orders(id,business_id,restaurant_id,location_id,customer_id,status) VALUES
        (20,4,10,11,'${customer}','ready'),(21,4,10,12,'${customer}','preparing'),(22,4,10,11,'${stranger}','ready'),
        (23,5,10,11,'${customer}','ready');
      CREATE TABLE food_order_items(id int, order_id int, item_name text, quantity int, line_total_cents int);
      INSERT INTO food_order_items VALUES (1,20,'Visible plate',2,100),(2,21,'Private plate',1,200);
    `);
    await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227034000_primary_message_content_envelopes.sql'),'utf8'));
    expect(await send()).toBe(201);
    expect(await send()).toBe(200);
    expect(await send(requestId, 'Changed')).toBe(409);
    const result = await pg.query(`SELECT m.conversation_id, m.content, m.sender_id FROM messages m
      JOIN business_messages bm ON bm.legacy_message_id=m.id AND bm.content=m.content`);
    expect(result.rows).toEqual([{ conversation_id: linked, content: 'Ready for pickup', sender_id: agent }]);
    const {rows:[copied]}=await pg.query(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m
      JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.client_message_id=$1`,[requestId]);
    expect(primary.decrypt(copied,env)).toBe('Ready for pickup');
    expect(deliveries).toEqual([[customer, 'message:new', 'COMMIT']]);
    expect(enqueueMessageNotifications).toHaveBeenCalledTimes(1);
    expect(enqueueMessageNotifications).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: linked, recipientIds: [customer], actionUrl: `/messages/${linked}`,
    }));
    expect(sendNotification.mock.calls.map(([payload]) => payload.userId)).toEqual([owner]);
    expect(JSON.stringify(sendNotification.mock.calls)).not.toContain('Ready for pickup');
    await pg.exec("UPDATE conversations SET status='blocked'");
    expect(await send(uuid(8))).toBe(409);
    await pg.exec(`UPDATE conversations SET status='active', customer_id='${stranger}'`);
    expect(await send(uuid(9))).toBe(409);
    await pg.exec(`UPDATE conversations SET customer_id='${customer}';
      ALTER TABLE messages ADD CONSTRAINT synthetic_failure CHECK (content <> 'Rejected')`);
    expect(await send(uuid(10), 'Rejected')).toBe(500);
    expect((await pg.query('SELECT id FROM business_messages')).rows).toHaveLength(1);
    expect((await pg.query('SELECT id FROM messages')).rows).toHaveLength(1);
    expect(deliveries).toHaveLength(1);

    const upload = { file_key: `chat-attachments/c-${linked}/b-4/c-${thread}/${'a'.repeat(32)}.pdf`,
      file_name: 'fixture.pdf', file_size_bytes: 101, file_type: 'application/pdf' };
    expect(await send(uuid(11), '', [upload])).toBe(201);
    expect(await send(uuid(11), '', [upload])).toBe(200);
    expect(await send(uuid(11), '', [{ ...upload, file_name: 'changed.pdf' }])).toBe(409);
    const fileMessage = (await pg.query("SELECT attachments FROM messages WHERE message_type = 'attachment'")).rows;
    expect(fileMessage).toEqual([{ attachments: [expect.objectContaining({ key: upload.file_key, url: null })] }]);
    expect((await pg.query(`SELECT count(*)::int AS n FROM messages m JOIN message_content_envelopes e
      ON e.message_id=m.id WHERE m.message_type='attachment'`)).rows[0].n).toBe(0);
    expect(deliveries).toHaveLength(2);

    const read = async (orders, markRead = false) => {
      const req = { user: { id: agent }, business: { id: 4 }, businessRole: 'employee', query: { markRead },
        params: { businessId: '4', conversationId: thread },
        permissions: new Set(['business.view', 'messages.view_assigned', ...(orders ? ['orders.view'] : [])]) };
      const res = { set: jest.fn(), json: jest.fn() };
      requireBusinessMessageAccess('view')(req, res, jest.fn());
      const next = jest.fn();
      await controller.getConversation(req, res, next);
      expect(next).not.toHaveBeenCalled();
      return res.json.mock.calls[0][0];
    };
    expect((await read(false)).order_rail).toBeNull();
    const detail = await read(true);
    expect(detail.order_rail).toMatchObject({ state: 'single',
      order: { id: '20', totalCents: null, pickupCodeState: 'pending', items: [{ name: 'Visible plate' }] } });
    expect(JSON.stringify(detail)).not.toMatch(/Private plate|synthetic-code/);
    expect((await pg.query('SELECT * FROM business_conversation_participants')).rows).toHaveLength(0);
    await pg.exec("INSERT INTO restaurant_location_memberships VALUES (1,10,12,'active')");
    expect((await read(true, true)).order_rail).toEqual({ state: 'multiple' });
    expect((await pg.query('SELECT user_id FROM business_conversation_participants')).rows).toEqual([{ user_id: agent }]);
    await pg.exec("UPDATE food_orders SET status='completed' WHERE id IN (20,21)");
    expect((await read(true)).order_rail).toBeNull();

    // The same buyer can contact this business about unrelated jobs.
    const second = uuid(12);
    await pg.exec(`INSERT INTO conversations VALUES ('${second}','${customer}','${owner}',4,null,'active')`);
    const secondThread = await ensureBusinessConversation({ businessId: 4, customerId: customer, legacyConversationId: second });
    expect(secondThread).toBeTruthy();
    expect(secondThread).not.toBe(thread);
    const key = `chat-attachments/c-${second}/${'b'.repeat(32)}.pdf`;
    const incoming = { senderId: customer, senderType: 'customer', content: '', legacyConversationId: second,
      legacyMessageId: uuid(13), clientMessageId: uuid(14),
      attachments: [{ key, filename: 'buyer.pdf', type: 'application/pdf', size: 111 }] };
    await pg.query(`INSERT INTO messages(id, conversation_id, sender_id, content, message_type, attachments, client_message_id)
      VALUES ($1,$2,$3,'','attachment',$4::jsonb,$5)`,
      [incoming.legacyMessageId, second, customer, JSON.stringify(incoming.attachments), incoming.clientMessageId]);
    expect(await mirrorMessage({ ...incoming, businessConversationId: thread })).toBeNull();
    const target = { ...incoming, businessConversationId: secondThread };
    const id = await mirrorMessage(target);
    expect(id).toBeTruthy();
    expect(await mirrorMessage(target)).toBe(id);
    const stored = await pg.query('SELECT file_url FROM business_message_attachments WHERE message_id = $1', [id]);
    expect(stored.rows).toEqual([{ file_url: 'private://' + key }]);

    const changeStatus = async method => {
      const req = { business: { id: 4 }, user: { id: agent }, params: { businessId: '4', conversationId: thread },
        permissions: new Set(['business.view', 'messages.view_assigned', 'messages.reply']) };
      const res = { json: jest.fn(), set: jest.fn() };
      requireBusinessMessageAccess('reply')(req, res, jest.fn());
      const next = jest.fn();
      await controller[method](req, res, next);
      expect(next).not.toHaveBeenCalled();
    };
    const primaryStatus = async () => (await pg.query('SELECT status FROM conversations WHERE id = $1', [linked])).rows[0].status;
    await changeStatus('archiveConversation');
    expect(await primaryStatus()).toBe('archived');
    await pg.query("UPDATE conversations SET status='blocked' WHERE id=$1", [linked]);
    await changeStatus('restoreConversation');
    expect(await primaryStatus()).toBe('blocked');
    await pg.query("UPDATE conversations SET status='active', customer_id=$2 WHERE id=$1", [linked, stranger]);
    await changeStatus('archiveConversation');
    expect(await primaryStatus()).toBe('active');
    await checkStorefront(pg);

  } finally {
    for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
}, 45000);

async function checkStorefront(pg) {
  const { createRestaurantCustomerMessage } = require('../controllers/foodController');
  const buyer = uuid(31);
  await pg.exec(`
    ALTER TABLE users ADD COLUMN email_verified boolean DEFAULT true,
      ADD COLUMN onboarding_completed boolean DEFAULT true;
    INSERT INTO users(id) VALUES ('${buyer}');
    ALTER TABLE conversations ALTER COLUMN id SET DEFAULT gen_random_uuid(), ALTER COLUMN status SET DEFAULT 'active';
    ALTER TABLE messages ADD COLUMN created_at timestamptz DEFAULT now(),
      ADD COLUMN is_read boolean DEFAULT false;
    CREATE TABLE food_restaurants(id int, business_id int, owner_user_id uuid, display_name text, status text, is_hidden_by_admin bool);
    INSERT INTO food_restaurants VALUES (55,4,'${owner}','Fixture kitchen','active',false);
    CREATE TABLE food_restaurant_customer_messages(id serial,restaurant_id int,business_id int,customer_user_id uuid,
      subject text,message text,metadata jsonb,status text DEFAULT 'open',conversation_id uuid,chat_message_id uuid,
      client_message_id uuid,created_at timestamptz DEFAULT now(),UNIQUE(restaurant_id,customer_user_id,client_message_id));
  `);
  const submit = async (message, key = uuid(32)) => {
    const req = { user: { id: buyer }, params: { restaurantId: '55' }, body: { message, clientMessageId: key },
      get: () => undefined };
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
    const next = jest.fn();
    await createRestaurantCustomerMessage(req, res, next);
    return { status: next.mock.calls[0]?.[0]?.statusCode ?? res.status.mock.calls[0]?.[0], data: res.json.mock.calls[0]?.[0] };
  };
  sendNotification.mockClear();
  const first = await submit('Synthetic question');
  expect(first.status).toBe(201);
  const retry = await submit('Synthetic question');
  expect(retry.status).toBe(200);
  expect(retry.data.conversationId).toBe(first.data.conversationId);
  expect(retry.data.message.chat_message_id).toBe(first.data.message.chat_message_id);
  expect(await submit('Different question')).toEqual({ status: 409 });
  expect(sendNotification.mock.calls.map(([payload]) => payload.userId)).toEqual([owner]);
  await pg.query("UPDATE conversations SET status='blocked' WHERE id=$1", [first.data.conversationId]);
  expect((await submit('Blocked', uuid(33))).status).toBe(409);
  const copies = await pg.query(`SELECT r.id FROM food_restaurant_customer_messages r
    JOIN messages m ON m.id=r.chat_message_id AND m.conversation_id=r.conversation_id
    JOIN business_messages bm ON bm.legacy_message_id=m.id AND bm.content=m.content
    JOIN business_conversations bc ON bc.id=bm.conversation_id AND bc.legacy_conversation_id=m.conversation_id
    WHERE bc.customer_id=$1 AND bc.business_id=4`, [buyer]);
  expect(copies.rows).toEqual([{ id: first.data.message.id }]);
}

'use strict';

const express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/guestProfileMessageEncryption',()=>({...jest.requireActual('../security/guestProfileMessageEncryption'),
  STAGE_GUEST_PROFILE_MESSAGES:true,READ_GUEST_PROFILE_MESSAGES:true}));
jest.mock('../services/guestProfileChatVerification',()=>{
  const actual=jest.requireActual('../services/guestProfileChatVerification');
  return {...actual, extractGuestAuth:jest.fn(),loadVerifiedGuestSession:jest.fn(),verifyGuestCode:jest.fn(),tokenMatchesProfile:jest.fn(()=>true)};
});
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),getSignedDownloadUrl:jest.fn(),getObjectStream:jest.fn(),uploadFile:jest.fn(),deleteFile:jest.fn()}));
const storage=require('../utils/storage');
const encryption=require('../security/guestProfileMessageEncryption');
const verify=require('../services/guestProfileChatVerification');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const chatRoutes=require('../routes/chat');
const inbox=require('../controllers/messageController');
const admin=require('../controllers/conversationsAdminController');
const chatController=require('../controllers/chatController');
const guestController=require('../controllers/guestChatController');
const sockets=require('../services/socketService');

const session='00000000-0000-4000-8000-000000000111';
const foreign='00000000-0000-4000-8000-000000000222';
const helper='00000000-0000-4000-8000-000000000333';
const outsider='00000000-0000-4000-8000-000000000444';
let rows;
function encrypted(id,sessionId,type,message){
  const row={id:String(id),session_id:sessionId,sender_type:type,sender_name:'Synthetic',message,
    client_message_id:null,attachments:[],created_at:'2026-12-20T00:00:00Z'};
  const sealed={...row,message_encrypted:encryption.seal(row),message_encryption_version:2};
  delete sealed.message;return sealed;
}
beforeEach(()=>{
  resetMocks();jest.clearAllMocks();
  process.env.OXSTEED_KEK='1'.repeat(64);
  process.env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'guestfixture'}));
  verify.extractGuestAuth.mockReturnValue({token:'fixture-token',sessionId:session});
  verify.loadVerifiedGuestSession.mockResolvedValue({id:session,helper_id:null,business_id:null});
  rows=[encrypted(1,session,'guest','Synthetic guest'),encrypted(2,session,'helper','Synthetic reply')];
});
function guestApp(){
  const app=express();app.use(express.json());app.use('/api/chat',chatRoutes);return app;
}
function inboxApp(actor){
  const app=express();app.use((req,_res,next)=>{req.user={id:actor,role:'helper'};next();});
  app.get('/inquiry/:id/messages',inbox.getGuestInquiryMessages);app.get('/inquiries',inbox.getGuestInquiries);
  return app;
}
function response(){
  return {status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
}

test('guest list searches for literal name and email characters on the requested business page',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[]});
  await request(inboxApp(helper)).get('/inquiries')
    .query({business_id:'4',limit:'50',offset:'100',search:'20%_off\\today'}).expect(200);
  const [sql,params]=mockQuery.mock.calls[0];
  expect(params).toEqual([helper,4,'%20\\%\\_off\\\\today%',50,100]);
  expect(sql).toContain("ESCAPE '\\'");
});
test.each(['business_id=2147483648','business_id=1e3','offset=99999999999999999999'])(
  'guest list rejects an invalid filter before querying (%s)',async query=>{
    await request(inboxApp(helper)).get('/inquiries?'+query).expect(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

test('actual mounted verified guest history strict projection decrypts bound session only; no cipher disclosure or raw fallback',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[...rows].reverse()});
  const res=await request(guestApp()).get('/api/chat/sessions/guest/messages').set('Authorization','Guest fixture-token');
  expect(res.status).toBe(200);expect(res.body.map(r=>r.content)).toEqual(['Synthetic guest','Synthetic reply']);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(mockQuery.mock.calls[0][0]).toMatch(/ORDER BY created_at DESC, id DESC/);
  expect(JSON.stringify(res.body)).not.toContain('message_encrypted');
  expect(mockQuery.mock.calls[0][1]).toEqual([session]);
  expect(mockQuery.mock.calls[0][0].split('FROM')[0]).not.toMatch(/(?:^|[,\s])message(?:[,\s]|$)/);
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[encrypted(3,foreign,'helper','foreign private fixture')]});
  const wrong=await request(guestApp()).get('/api/chat/sessions/guest/messages').set('Authorization','Guest fixture-token');
  expect(wrong.status).toBe(500);expect(JSON.stringify(wrong.body)).not.toContain('foreign private');
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[{...rows[0],message_encrypted:null,message:'legacy should not release'}]});
  const corrupt=await request(guestApp()).get('/api/chat/sessions/guest/messages').set('Authorization','Guest fixture-token');
  expect(corrupt.status).toBe(500);expect(JSON.stringify(corrupt.body)).not.toContain('legacy should');
  resetMocks();const denied=await request(guestApp()).get('/api/chat/sessions/guest/messages');
  expect(denied.status).toBe(401);expect(mockQuery).not.toHaveBeenCalled();
});

test('guest history returns only scoped attachment URLs, never raw storage keys',async()=>{
  const ownKey=`guest-chat-attachments/s-${session}/own.pdf`;
  const foreignKey=`guest-chat-attachments/s-${foreign}/foreign.pdf`;
  const row=encrypted(3,session,'helper','');
  row.attachments=[{key:ownKey,url:'https://fixture.invalid/old.pdf',filename:'own.pdf',type:'application/pdf'},
    {key:foreignKey,url:'https://fixture.invalid/private.pdf',filename:'foreign.pdf',type:'application/pdf'}];
  storage.getSignedDownloadUrl.mockResolvedValueOnce('https://fixture.invalid/signed.pdf');
  mockQuery.mockResolvedValueOnce({rows:[row]});
  const res=await request(guestApp()).get('/api/chat/sessions/guest/messages').set('Authorization','Guest fixture-token');
  expect(res.status).toBe(200);
  expect(res.body[0].attachments).toEqual([{url:'https://fixture.invalid/signed.pdf',filename:'own.pdf',type:'application/pdf'}]);
  expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(1);
  expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith(ownKey,900);
  expect(JSON.stringify(res.body)).not.toContain(foreignKey);
});

test('provider guest inquiry messages query newest 500 DESC and return chronological order', async () => {
  const inquiry = { id: session, helper_id: helper, business_id: null, guest_name: 'Fixture' };
  const newestFirst = [
    encrypted(600, session, 'helper', 'body-600'),
    encrypted(101, session, 'guest', 'body-101'),
  ];
  mockQuery
    .mockResolvedValueOnce({ rows: [inquiry] })
    .mockResolvedValueOnce({ rows: newestFirst })
    .mockResolvedValueOnce({ rows: [] });
  const res = await request(inboxApp(helper)).get(`/inquiry/${session}/messages`);
  expect(res.status).toBe(200);
  expect(res.body.map((row) => row.content)).toEqual(['body-101', 'body-600']);
  const historyCall = mockQuery.mock.calls.find(
    ([sql]) => String(sql).includes('FROM guest_profile_chat_messages') && String(sql).includes('LIMIT $3'),
  );
  expect(historyCall).toBeTruthy();
  expect(historyCall[0]).toMatch(/ORDER BY created_at DESC/);
  resetMocks();
});

test('helper thread strict body read preserves authorization, scoped rows and true empty case without inbound plaintext seed',async()=>{
  const inquiry={id:session,helper_id:helper,business_id:null,guest_name:'Fixture'};
  mockQuery.mockResolvedValueOnce({rows:[inquiry]}).mockResolvedValueOnce({rows:[...rows].reverse()}).mockResolvedValueOnce({rows:[]});
  const res=await request(inboxApp(helper)).get('/inquiry/'+session+'/messages');
  expect(res.status).toBe(200);expect(res.body.map(r=>r.content)).toEqual(['Synthetic guest','Synthetic reply']);
  expect(JSON.stringify(res.body)).not.toContain('message_encrypted');
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[inquiry]});
  const denied=await request(inboxApp(outsider)).get('/inquiry/'+session+'/messages');
  expect(denied.status).toBe(403);expect(mockQuery.mock.calls.some(([sql])=>sql.includes('FROM guest_profile_chat_messages'))).toBe(false);
  for(const hasBody of [false,true]){
    resetMocks();mockQuery.mockResolvedValueOnce({rows:[inquiry]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{has_legacy_body:hasBody}]});
    const empty=await request(inboxApp(helper)).get('/inquiry/'+session+'/messages');
    expect(empty.status).toBe(hasBody?500:200);
    if(!hasBody)expect(empty.body).toEqual([]);
    expect(mockQuery.mock.calls.at(-1)[0]).toContain("NULLIF(message,'') IS NOT NULL");
  }
});

test('strict scoped inbox latest preview decrypts exactly joined row; unresolved legacy inbound body fails closed',async()=>{
  const latest=rows[1];
  const joined={id:session,helper_id:helper,business_id:null,guest_name:'Fixture',message:'',has_legacy_body:false,
    latest_id:latest.id,latest_session_id:latest.session_id,latest_sender_type:latest.sender_type,
    latest_client_message_id:latest.client_message_id,latest_message_encrypted:latest.message_encrypted,
    latest_message_encryption_version:latest.message_encryption_version};
  mockQuery.mockResolvedValueOnce({rows:[joined]});
  const res=await request(inboxApp(helper)).get('/inquiries');
  expect(res.status).toBe(200);expect(res.body[0].last_message).toBe('Synthetic reply');
  expect(JSON.stringify(res.body)).not.toContain('message_encrypted');
  const sql=mockQuery.mock.calls[0][0];
  expect(sql).toContain("NULLIF(g.message,'') IS NOT NULL");
  expect(sql).toContain('gm.message_encrypted');
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[{...joined,has_legacy_body:true}]});
  const denied=await request(inboxApp(helper)).get('/inquiries');
  expect(denied.status).toBe(500);expect(JSON.stringify(denied.body)).not.toContain('Synthetic reply');
});

test('admin strict guest break-glass paged reader persists existing audit and never reports corrupt body as empty history',async()=>{
  const req={user:{id:helper},params:{id:session},query:{},body:{reason:'fixture review of guest inquiry'},headers:{}};
  let failAudit=false,damage=false;
  mockQuery.mockImplementation(async(sql)=>{
    if(sql.includes('FROM guest_profile_chat_inbound'))return{rows:[{id:session,guest_name:'Fixture',has_legacy_body:false}]};
    if(sql.includes('INSERT INTO admin_conversation_access_log')){if(failAudit)throw new Error('synthetic denial');return{rows:[]};}
    if(sql.includes('COUNT(*)')&&sql.includes('guest_profile_chat_messages'))return{rows:[{count:'2'}]};
    if(sql.includes('FROM guest_profile_chat_messages'))return{rows:damage?[{...rows[0],message_encrypted:'bad'}]:rows};
    return{rows:[]};
  });
  let res=response();await admin.getGuestInquiry(req,res);
  expect(res.json.mock.calls[0][0].messages.map(r=>r.content)).toEqual(['Synthetic guest','Synthetic reply']);
  const auditIndex=mockQuery.mock.calls.findIndex(([q])=>q.includes('INSERT INTO admin_conversation_access_log'));
  const bodyIndex=mockQuery.mock.calls.findIndex(([q])=>q.includes('FROM guest_profile_chat_messages')&&!q.includes('COUNT(*)'));
  expect(auditIndex).toBeGreaterThan(-1);expect(auditIndex).toBeLessThan(bodyIndex);
  failAudit=true;res=response();await admin.getGuestInquiry(req,res);
  expect(res.status).toHaveBeenCalledWith(500);expect(JSON.stringify(res.json.mock.calls)).not.toContain('Synthetic guest');
  failAudit=false;damage=true;res=response();await admin.getGuestInquiry(req,res);
  expect(res.status).toHaveBeenCalledWith(500);expect(JSON.stringify(res.json.mock.calls)).not.toContain('Synthetic guest');
});

test('strict claim transfers authorized attachment bytes and original timestamp to destination',async()=>{
  const account={id:outsider,first_name:'Fixture',email:'fixture@example.test',email_verified:true,is_active:true};
  const inquiry={id:session,helper_id:helper,business_id:null,guest_name:'Fixture guest',has_legacy_body:true};
  const key=`guest-chat-attachments/s-${session}/fixture.jpg`,destination='chat-attachments/c-fixture-conversation/copied.jpg';
  const withFile={...rows[1],attachments:[{key,url:'old',filename:'fixture.jpg',type:'image/jpeg'}]};
  storage.getObjectStream.mockResolvedValue(require('node:stream').Readable.from([Buffer.from('synthetic image')]));
  storage.uploadFile.mockResolvedValue(destination);storage.getSignedDownloadUrl.mockResolvedValue('https://fixture.invalid/signed');
  mockQuery.mockResolvedValueOnce({rows:[account]}).mockResolvedValueOnce({rows:[inquiry]})
    .mockResolvedValueOnce({rows:[{id:'fixture-conversation'}]}).mockResolvedValueOnce({rows:[withFile]})
    .mockResolvedValueOnce({rows:[{id:'m1'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
  const res=response(),next=jest.fn();
  await chatController.claimGuestProfileChatSessions({user:{id:outsider},body:{}},res,next);
  expect(next).not.toHaveBeenCalled();
  expect(storage.getObjectStream).toHaveBeenCalledWith(key);
  expect(storage.uploadFile).toHaveBeenCalledWith(Buffer.from('synthetic image'),'chat-attachments/c-fixture-conversation','fixture.jpg','image/jpeg');
  const copy=mockQuery.mock.calls.find(([q])=>q.includes('INSERT INTO messages'))[1];
  expect(JSON.parse(copy[3])[0]).toEqual(expect.objectContaining({key:destination,url:'https://fixture.invalid/signed'}));
  expect(copy[4]).toBe('2026-12-20T00:00:00Z');
});

test('strict claim uses current verified account and exact owned decrypted messages, preserves guest/helper mirror and omits system; never reconstructs zero-row legacy body',async()=>{
  const account={id:outsider,first_name:'Fixture',email:'fixture@example.test',email_verified:true,is_active:true};
  const inquiry={id:session,helper_id:helper,business_id:null,guest_name:'Fixture guest',has_legacy_body:true};
  const req={user:{id:outsider},body:{}};
  sockets.broadcastToUser=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[account]}).mockResolvedValueOnce({rows:[inquiry]})
    .mockResolvedValueOnce({rows:[{id:'fixture-conversation'}]})
    .mockResolvedValueOnce({rows:[...rows,encrypted(3,session,'system_ai','System notice') ]})
    .mockResolvedValueOnce({rows:[{id:'m1'}]}).mockResolvedValueOnce({rows:[{id:'m2'}]})
    .mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
  const res=response(),next=jest.fn();
  await chatController.claimGuestProfileChatSessions(req,res,next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json.mock.calls[0][0].count).toBe(1);
  const copies=mockQuery.mock.calls.filter(([q])=>q.includes('INSERT INTO messages'));
  expect(copies.map(([,p])=>p)).toEqual([
    ['fixture-conversation',outsider,'Guest inquiry from Fixture guest:\nSynthetic guest','[]','2026-12-20T00:00:00Z'],
    ['fixture-conversation',helper,'Helper reply from guest inquiry:\nSynthetic reply','[]','2026-12-20T00:00:00Z']
  ]);
  expect(mockQuery.mock.calls[0][0]).toContain('email_verified = TRUE');
  expect(mockQuery.mock.calls[1][0]).toContain("NULLIF(message,'') IS NOT NULL");
  expect(mockQuery.mock.calls[1][1]).toEqual(['fixture@example.test']);
  resetMocks();sockets.broadcastToUser.mockClear();
  mockQuery.mockResolvedValueOnce({rows:[account]}).mockResolvedValueOnce({rows:[inquiry]})
    .mockResolvedValueOnce({rows:[{id:'fixture-conversation'}]}).mockResolvedValueOnce({rows:[]});
  const blocked=response(),blockedNext=jest.fn();
  await chatController.claimGuestProfileChatSessions(req,blocked,blockedNext);
  expect(blockedNext.mock.calls[0][0]).toMatchObject({code:'guest_legacy_inbound_body_unavailable'});
  expect(blocked.json).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([q])=>q.includes('INSERT INTO messages')||q.includes('SET claimed_user_id'))).toBe(false);
  expect(sockets.broadcastToUser).not.toHaveBeenCalled();
});

test('legacy guest token direct history strict path keeps bound session, refuses unresolved inbound body before returning history',async()=>{
  const token=guestController.createGuestToken(session), req={params:{sessionId:session},headers:{authorization:'Guest '+token}};
  const next=jest.fn(),res=response();
  mockQuery.mockResolvedValueOnce({rows:[{id:session,message:'',has_legacy_body:false}]}).mockResolvedValueOnce({rows});
  await guestController.getSession(req,res,next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json.mock.calls[0][0].messages.map(m=>m.message)).toEqual(['Synthetic guest','Synthetic reply']);
  expect(res.json.mock.calls[0][0].session.has_legacy_body).toBeUndefined();
  resetMocks();
  mockQuery.mockResolvedValueOnce({rows:[{id:session,message:null,has_legacy_body:true}]});
  const blocked=response(),denied=jest.fn();
  await guestController.getSession(req,blocked,denied);
  expect(denied.mock.calls[0][0]).toMatchObject({code:'guest_legacy_inbound_body_unavailable'});
  expect(blocked.json).not.toHaveBeenCalled();
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('verified legacy delivery decrypts exact guest row for existing worker notification; corruption skips delivery instead of sending plaintext fallback',async()=>{
  sockets.broadcastToUser=jest.fn();
  sockets.isOnline=jest.fn(()=>true);
  verify.verifyGuestCode.mockResolvedValue({helperId:helper,businessId:null});
  const req={body:{sessionId:session,guestEmail:'fixture@example.test',code:'000000'}};
  mockQuery.mockResolvedValueOnce({rows:[{guest_verified_at:null}]})
    .mockResolvedValueOnce({rows:[{guest_name:'Fixture',guest_email:'fixture@example.test',helper_id:helper,business_id:null}]})
    .mockResolvedValueOnce({rows:[rows[0]]})
    .mockResolvedValueOnce({rows:[{level:'all',email_digest:false,muted:false}]});
  const res=response();
  await chatController.verifyGuestProfileChatCode(req,res,jest.fn());
  expect(res.json.mock.calls[0][0].success).toBe(true);
  expect(sockets.broadcastToUser).toHaveBeenCalledWith(helper,'profile_chat:new_message',
    expect.objectContaining({message:expect.objectContaining({content:'Synthetic guest',sender_type:'guest'})}));
  resetMocks();sockets.broadcastToUser.mockClear();
  mockQuery.mockResolvedValueOnce({rows:[{guest_verified_at:null}]})
    .mockResolvedValueOnce({rows:[{guest_name:'Fixture',guest_email:'fixture@example.test',helper_id:helper,business_id:null}]})
    .mockResolvedValueOnce({rows:[{...rows[0],message_encrypted:'bad',message:'legacy should not send'}]});
  const failed=response();
  await chatController.verifyGuestProfileChatCode(req,failed,jest.fn());
  // Verification already completed; existing best-effort notification semantics
  // remain. Corrupt stored content must not be delivered.
  expect(failed.json.mock.calls[0][0].success).toBe(true);
  expect(sockets.broadcastToUser).not.toHaveBeenCalled();
});

test('failed provider history never updates read cursor; backward pages use bound cursor without read side effects',async()=>{
  const inquiry={id:session,helper_id:helper,business_id:null};
  mockQuery.mockResolvedValueOnce({rows:[inquiry]}).mockRejectedValueOnce(new Error('synthetic failed history'));
  expect((await request(inboxApp(helper)).get('/inquiry/'+session+'/messages')).status).toBe(500);
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO guest_profile_chat_read_cursors'))).toBe(false);
  resetMocks();
  mockQuery.mockResolvedValueOnce({rows:[inquiry]}).mockResolvedValueOnce({rows:[rows[0]]});
  expect((await request(inboxApp(helper)).get('/inquiry/'+session+'/messages?before=2&limit=50')).status).toBe(200);
  expect(mockQuery.mock.calls[1][1]).toEqual([session,'2',50]);
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO guest_profile_chat_read_cursors'))).toBe(false);
});

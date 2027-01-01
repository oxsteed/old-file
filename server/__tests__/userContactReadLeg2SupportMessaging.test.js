'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue(undefined)}));
const {userContactColumns,generateUserId}=require('../security/contactFields');
const recipient=require('../services/customer360Inbox');
const Routing=require('../services/supportRoutingService');
const ws=require('../services/websocketService');
const message=require('../controllers/messageController');
const sync=require('../services/businessConversationSync');
const express=require('express'),request=require('supertest');
const id=generateUserId(),otherId=generateUserId(),email='fixture@example.test';
const contact=userContactColumns(id,{email,phone:'+15550100000'});
const other=userContactColumns(otherId,{email:'other@example.test',phone:null});
beforeEach(()=>{resetMocks();jest.clearAllMocks();});
test('Customer 360 authorized recipient authenticates canonical email, masks DTO channel, excludes administrators/deleted and avoids optional SMS email',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{...contact,role:'customer',email_verified:true}]}).mockResolvedValueOnce({rows:[{id,role:'customer',phone_verified:true,phone_number:'+15550100000'}]}).mockResolvedValueOnce({rows:[{...contact,role:'admin'}]});
 const r=await recipient.recipient(id);expect(r.email).toBe(email);expect(r).not.toHaveProperty('email_encrypted');expect(recipient.channels(r).email.to).not.toBe(email);
 const sms=await recipient.recipient(id,{includeEmail:false});expect(sms.phone_number).toBe('+15550100000');expect(mockQuery.mock.calls[1][0]).not.toMatch(/\bemail\b|email_encrypted/);
 await expect(recipient.recipient(id)).rejects.toMatchObject({code:'customer_not_messageable'});
});
test('routable agent owner ID, not support-agent ID, binds AAD and cannot route corrupt row',async()=>{
 const a={id:'support-agent-id',first_name:'Fixture',__uc_agent_id:id,__uc_agent_deleted_at:null,__uc_agent_email_encrypted:contact.email_encrypted,__uc_agent_email_blind_index:contact.email_blind_index};
 mockQuery.mockResolvedValueOnce({rows:[a]}).mockResolvedValueOnce({rows:[{...a,__uc_agent_id:otherId}]});
 const result=await Routing.findAgentsBySkill(['technical'],17);expect(result[0]).toEqual({id:a.id,first_name:a.first_name,email});
 const [sql,params]=mockQuery.mock.calls[0];expect(sql).toContain('u.id AS __uc_agent_id');expect(sql).not.toMatch(/u\.email\b/);expect(sql).toContain('u.deleted_at IS NULL');expect(params).toEqual([17,['technical']]);
 expect(await Routing.findAgentsBySkill(['technical'],17)).toEqual([]);
});
test('staff ticket presence does not project canonical email or publish it in fallback name',async()=>{
 const ticketId='fixture-ticket',rooms=new Set(),socket={id:'fixture-socket',userId:id,userRole:'admin',connected:true,rooms,join:r=>rooms.add(r)};
 mockQuery.mockResolvedValueOnce({rows:[{id,role:'admin',email:'legacy@example.test'}]});
 await ws.registerTicketViewer(socket,ticketId);
 expect(ws.ticketViewers.get(ticketId).get(socket.id).name).toBe('Support staff');expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bemail\b/);
 ws.ticketViewers.delete(ticketId);
});
test.each([false,true])('business message mirror reads exact sender contact; corrupt mirror never uses legacy fallback (%s)',async corrupt=>{
 const conversation={customer_id:id,helper_id:otherId,business_id:17,business_name:'Fixture',job_id:null};
 const clientMessageId=generateUserId(),convId=generateUserId(),content='Fixture message';
 mockQuery.mockResolvedValueOnce({rows:[conversation]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:'fixture-message',conversation_id:convId,sender_id:id,content,client_message_id:clientMessageId}]}).mockResolvedValueOnce({rows:[]});
 const linkId=generateUserId(),mirrorId=generateUserId();
 mockQuery.mockImplementation(async (sql,params)=>{
  if(sql.includes('FOR SHARE OF m'))return {rows:[{id:'fixture-message',conversation_id:convId,sender_id:id,content,client_message_id:clientMessageId,created_at:'2026-12-31T10:00:00Z',message_type:'text',attachments:[]}]};
  if(sql.includes('__uc_customer_email_encrypted'))return {rows:[{
   id:convId,business_id:17,customer_id:id,helper_id:otherId,business_owner:otherId,first_name:'Fixture',last_name:'Customer',
   __uc_customer_id:id,__uc_customer_deleted_at:null,__uc_customer_email_encrypted:corrupt?other.email_encrypted:contact.email_encrypted,
   __uc_customer_email_blind_index:contact.email_blind_index,email:'legacy@example.test'
  }]};
  if(sql.includes('SELECT id,business_id,customer_id,conversation_type,status FROM business_conversations'))return {rows:[{id:linkId,business_id:17,customer_id:id,conversation_type:'customer',status:'active'}]};
  if(sql.includes('INSERT INTO business_messages'))return {rows:[{id:mirrorId}]};
  return {rows:[]};
 });
 const a=express();a.use(express.json());a.use((req,res,next)=>{req.user={id,first_name:'Fixture'};next()});a.post('/api/messages/conversations/:conversationId',message.sendMessage);a.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code}));
 const r=await request(a).post('/api/messages/conversations/'+convId).send({content,clientMessageId});expect(r.status).toBe(201);
 const lookup=mockQuery.mock.calls.find(([q])=>q.includes('__uc_customer_email_encrypted'));expect(lookup[1]).toEqual([convId,17]);expect(lookup[0]).not.toMatch(/u\.email\b/);
 const insert=mockQuery.mock.calls.find(([q])=>q.includes('INSERT INTO business_messages'));
 if(corrupt)expect(insert).toBeUndefined();else expect(insert[1]).toEqual(expect.arrayContaining([linkId,id,email,convId]));
});

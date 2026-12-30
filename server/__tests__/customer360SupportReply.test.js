'use strict';
jest.mock('../services/customer360Workspace',()=>({target:jest.fn(),access:jest.fn(),sources:{tickets:{grant:'support'}}}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../controllers/supportConversationsController',()=>({addMessage:jest.fn(async(req,res)=>res.status(201).json({id:'synthetic'}))}));
const workspace=require('../services/customer360Workspace');
const {addMessage}=require('../controllers/supportConversationsController');
const {inboxSupportReply}=require('../controllers/customer360UpgradesController');
const requestId='00000000-0000-4000-8000-000000000555';
const target='00000000-0000-4000-8000-000000000123';
const makeReq=()=>({params:{userId:target,ticketId:'00000000-0000-4000-8000-000000000789'},user:{id:'admin'},body:{content:'Synthetic support reply',customer360TargetId:'foreign-target',isInternal:true},get:()=>requestId});
const makeRes=()=>{const res={set:jest.fn(),status:jest.fn(),json:jest.fn()};res.status.mockReturnValue(res);return res;};
beforeEach(()=>jest.clearAllMocks());
test('adapter uses verified target, strips internal and foreign customer body fields and retains exact retry identity',async()=>{
 workspace.target.mockResolvedValue({id:target});workspace.access.mockReturnValue(async()=>true);
 const req=makeReq(),res=makeRes(),next=jest.fn();
 await inboxSupportReply(req,res,next);
 expect(next).not.toHaveBeenCalled(); expect(addMessage).toHaveBeenCalledTimes(1);
 expect(req.customer360TargetId).toBe(target);expect(req.body).toEqual({content:'Synthetic support reply',clientMessageId:requestId,isInternal:false,messageType:'text'});
 expect(req.params.conversationId).toBe(req.params.ticketId);expect(res.status).toHaveBeenCalledWith(201);
});
test('denied staff cannot reach the conversation message handler',async()=>{
 workspace.target.mockResolvedValue({id:target});workspace.access.mockReturnValue(async(grant)=>grant.grant!=='support');
 const next=jest.fn();await inboxSupportReply(makeReq(),makeRes(),next);
 expect(next).toHaveBeenCalledWith(expect.objectContaining({statusCode:403}));expect(addMessage).not.toHaveBeenCalled();
});

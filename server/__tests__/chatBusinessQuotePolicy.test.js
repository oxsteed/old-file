'use strict';

const {mockQuery,resetMocks}=require('./setup');
jest.mock('../services/chatThreadAccess',()=>({
  conversationParticipantSql:jest.fn(()=> 'TRUE'),
  assertConversationParticipant:jest.fn(async()=>({id:'thread',business_id:1,customer_id:'customer',helper_id:'manager'})),
  assertGuestInquiryAccess:jest.fn(),
  assertBusinessAccess:jest.fn(async()=>({id:1,user_id:'owner',business_name:'Fixture',currency_code:'HTG'})),
}));
const mockPerms=new Set(['quotes.send','quotes.create','quotes.edit']);
let mockRole='manager', threshold=10000;
jest.mock('../services/businessMemberScope',()=>({
  canAccessBusinessThread:jest.fn(async()=>true),
  resolveMemberScopes:jest.fn(async()=>new Map([[1,{role:mockRole,permissions:mockPerms}]])),
}));
const ctl=require('../controllers/chatQuotesController');
const policy=require('../services/businessOwner/policyService');
const quote={id:'12',business_id:1,conversation_id:'thread',guest_session_id:null,status:'draft',total_cents:1000,
  currency_code:'HTG',created_by:'manager',version:1,title:'Fixture',line_items:[{description:'Test',quantity:1,unit_price_cents:1000}],tax_rate:0};
const expectNoWrite=()=>expect(mockQuery.mock.calls.some(([s])=>/INSERT INTO (business_quotes|messages|chat_quote_shares)|SET superseded_at/.test(s))).toBe(false);
const call=async(fn,body,params={})=>{
  const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()},next=jest.fn();
  await fn({user:{id:'manager'},body,params,get:()=>null},res,next);
  expect(next).not.toHaveBeenCalled();return res;
};
beforeEach(()=>{
  mockRole='manager';threshold=10000;
  mockPerms.add('quotes.send');mockPerms.add('quotes.create');
  resetMocks();mockQuery.mockImplementation(async sql=>{
    if(sql.includes('FROM business_operating_policies'))return {rows:[{version:3,quote_approval_cents:threshold}]};
    if(sql.includes('FROM business_quotes WHERE id'))return {rows:[quote]};
    return {rows:[]};
  });
});
test('pending existing draft cannot be shared even nominally below an unqualified threshold',async()=>{
  const res=await call(ctl.shareQuote,{kind:'business',businessId:1,conversationId:'thread',quoteId:'12'});
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'quote_approval_required'}));
  expectNoWrite();
});
test('quick build cannot create or publish an unapproved card',async()=>{
  const res=await call(ctl.shareQuote,{kind:'business',conversationId:'thread',line_items:quote.line_items});
  expect(res.status).toHaveBeenCalledWith(409);expectNoWrite();
});
test('scope requires quotes.send even when thread reply permitted',async()=>{
  mockPerms.delete('quotes.send');
  const res=await call(ctl.shareQuote,{kind:'business',conversationId:'thread',quoteId:'12'});
  expect(res.status).toHaveBeenCalledWith(403);expectNoWrite();
});
test('new revision cannot inherit prior approval and leaves parent intact',async()=>{
  const approved={...quote,status:'sent',approved_by:'owner',approved_total_cents:1000};
  mockQuery.mockImplementation(async sql=>{
    if(sql.includes('FROM business_operating_policies'))return {rows:[{version:3,quote_approval_cents:threshold}]};
    if(sql.includes('FROM business_quotes WHERE id'))return {rows:[approved]};
    return {rows:[]};
  });
  const res=await call(ctl.reviseQuote,{line_items:[{description:'Different terms',quantity:1,unit_price_cents:2000}]},{id:'12',kind:'business'});
  expect(res.status).toHaveBeenCalledWith(409);expectNoWrite();
});
test('actual quote policy proof binds currency, total, version, policy version, and independent approval',async()=>{
  const approved={...quote,approved_by:'owner',approved_total_cents:1000};
  const current={version:3,quote_approval_cents:10000};
  const db={query:jest.fn(async()=>({rows:[{ok:1}]}))};
  await policy.authorizeQuotePublication(db,approved,'manager',mockPerms,'manager',{policy:current});
  const [insert,args]=db.query.mock.calls[0];
  expect(insert).toContain('business.quote.published');
  expect(args.slice(0,4)).toEqual([1,'manager','manager','12']);
  expect(JSON.parse(args[4])).toMatchObject({currency_code:'HTG',total_cents:1000,quote_version:1,policy_version:3,approved_by:'owner',authorization:'independent_approval'});
  const stored=['1','12','HTG','1000','1','3','owner','manager'];
  db.query.mockImplementation(async (_sql,args)=>({rows:args.map(String).join('|')===stored.join('|')?[{ok:1}]:[]}));
  await expect(policy.assertQuoteAcceptanceAllowed(db,approved,{policy:current})).resolves.toBeUndefined();
  for(const changed of [{currency_code:'USD'},{total_cents:1001},{version:2},{approved_by:'manager'}])
    await expect(policy.assertQuoteAcceptanceAllowed(db,{...approved,...changed},{policy:current})).rejects.toMatchObject({code:'quote_approval_required'});
  await expect(policy.assertQuoteAcceptanceAllowed(db,approved,{policy:{...current,version:4}})).rejects.toMatchObject({code:'quote_approval_required'});
});
test('owner remains exempt and no-threshold manager can publish; self approval cannot count',async()=>{
  const db={query:jest.fn(async()=>({rows:[]}))};
  const current={version:3,quote_approval_cents:10000};
  await expect(policy.authorizeQuotePublication(db,quote,'owner',new Set(),'owner',{policy:current})).resolves.toBeUndefined();
  await expect(policy.authorizeQuotePublication(db,quote,'manager',mockPerms,'manager',{policy:{version:0,quote_approval_cents:null}})).resolves.toBeUndefined();
  await expect(policy.authorizeQuotePublication(db,{...quote,approved_by:'manager',approved_total_cents:1000},'manager',mockPerms,'manager',{policy:current})).rejects.toMatchObject({code:'quote_approval_required'});
});

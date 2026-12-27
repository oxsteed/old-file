'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const payments=require('../controllers/paymentsAdminController');
const disputes=require('../controllers/paymentDisputeAdminController');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const payer=generateUserId(),payee=generateUserId();
const a=userContactColumns(payer,{email:'payer@example.test'}),b=userContactColumns(payee,{email:'payee@example.test'});
const joined=(prefix,id,c,deleted=null)=>Object.fromEntries(Object.entries({id,deleted_at:deleted,email_encrypted:c?.email_encrypted??null,email_blind_index:c?.email_blind_index??null}).map(([k,v])=>['__uc_'+prefix+'_'+k,v]));
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn()});
beforeEach(resetMocks);
test('strict payment list binds each party AAD and preserves exact financial scope/currency without exposing metadata',async()=>{
 const row={id:2,amount:'1200.00',currency:'JPY',...joined('payer',payer,a),...joined('payee',payee,b)};
 mockQuery.mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rows:[{count:'1'}]});
 const r=res();await payments.listPayments({query:{status:'captured',page:'1',limit:'25'}},r);
 expect(r.json).toHaveBeenCalledWith({payments:[{id:2,amount:'1200.00',currency:'JPY',payer_email:a.email,payee_email:b.email}],total:1,page:1,limit:25,pages:1});
 const [[sql,params],[count,countParams]]=mockQuery.mock.calls;
 expect(sql).not.toMatch(/(?:payer|payee)\.email\b/);expect(sql).toContain('payer.email_encrypted');expect(sql).toContain('payee.email_encrypted');expect(sql).toContain('WHERE p.status = $1');expect(params).toEqual(['captured',25,0]);expect(count).toContain('WHERE p.status = $1');expect(countParams).toEqual(['captured']);
});
test('wrong-owner ciphertext makes entire payment list fail closed with no contact DTO',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{...joined('payer',payer,b),...joined('payee',payee,b)}]}).mockResolvedValueOnce({rows:[{count:'1'}]});
 const r=res();await payments.listPayments({query:{}},r);expect(r.status).toHaveBeenCalledWith(500);expect(r.json).toHaveBeenCalledWith({error:'Failed to fetch payments.'});
});
test('strict dispute queue keeps scope and deleted/missing historical filer contact null',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{total:2}]}).mockResolvedValueOnce({rows:[{id:1,...joined('filer',payer,a,'2026-01-01')},{id:2,...joined('filer',null,null)}]});
 const r=res(),next=jest.fn();await disputes.listPaymentDisputes({query:{status:'open'}},r,next);
 expect(next).not.toHaveBeenCalled();expect(r.json).toHaveBeenCalledWith({disputes:[{id:1,user_email:null},{id:2,user_email:null}],total:2,limit:50,offset:0});expect(mockQuery.mock.calls[1][0]).not.toMatch(/u\.email\b/);
});
test('strict subscription checkout rejects corrupt actor email before any provider methods or writes',async()=>{
 const controller=require('../controllers/subscriptionController'),stripe=require('stripe').__mockInstance;
 stripe.customers.create.mockClear();stripe.checkout.sessions.create.mockClear();
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('information_schema.columns'))return{rows:[{column_name:'active'}]};
  if(sql.includes('SELECT * FROM plans'))return{rows:[{id:7,slug:'premium',stripe_price_id:'price_fixture'}]};
  if(sql.includes('SELECT id FROM subscriptions'))return{rows:[]};
  if(sql.includes('FROM users WHERE id'))return{rows:[{...b,country:null}]};
  return{rows:[]};
 });
 const r=res(),next=jest.fn();await controller.createCheckout({user:{id:payer},body:{planSlug:'premium'}},r,next);
 expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'user_contact_read_unavailable'}));
 expect(stripe.customers.create).not.toHaveBeenCalled();expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
 const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('FROM users WHERE id'));expect(sql).not.toMatch(/\bemail\b/);expect(sql).toContain('deleted_at IS NULL');expect(params).toEqual([payer]);
 expect(mockQuery.mock.calls.some(([s])=>/^\s*(?:INSERT|UPDATE|DELETE)\b/i.test(s))).toBe(false);
});
test('strict invoice list retains scope and actual currency while authenticating bound rental counterparties',async()=>{
 const {listUserInvoices}=require('../services/userInvoicesService');
 mockQuery.mockResolvedValueOnce({rows:[{source_id:1,invoice_kind:'business',created_at:'2026-01-01',client_email:'snapshot@example.test'}]}).mockResolvedValueOnce({rows:[{source_id:2,invoice_kind:'tool_rental',created_at:'2026-01-02',currency_code:'KWD',...joined('owner',payee,b)}]});
 const result=await listUserInvoices({userId:payer,userEmail:a.email,view:'received'});
 expect(result.total).toBe(2);expect(result.invoices[0]).toMatchObject({client_email:b.email,currency_code:'KWD'});expect(Object.keys(result.invoices[0]).some(k=>k.startsWith('__uc_'))).toBe(false);
 const [sql,params]=mockQuery.mock.calls[1];expect(sql).not.toMatch(/uo\.email\b/);expect(sql).toContain('WHERE tri.customer_id = $1');expect(params).toEqual([payer]);
});

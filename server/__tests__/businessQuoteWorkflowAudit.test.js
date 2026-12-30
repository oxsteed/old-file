const { mockQuery, resetMocks } = require('./setup');
const quotes = require('../controllers/businessQuotesController');
jest.mock('../services/businessAuditLog', () => ({logBusinessAction:jest.fn()}));
jest.mock('../services/businessOwner/common', () => ({
  ...jest.requireActual('../services/businessOwner/common'),
  notify:jest.fn()
}));
const base = {
  id:7,business_id:3,client_name:'Fixture',title:'Fixture quote',line_items:[{description:'Repair',quantity:1,unit_price_cents:1000}],
  valid_until:null,tax_rate:0,status:'draft',currency_code:'USD'
};
const req = (body={}) => ({params:{businessId:'3',quoteId:'7',token:'fixture-test-token'},body,user:{id:'tester'},headers:{}});
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn(),set:jest.fn()});
beforeEach(resetMocks);
test('blank expiry stores null, invalid calendar dates get field errors', async()=>{
  const res=response(), next=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[base]});
  await quotes.createQuote(req({...base,valid_until:''}),res,next);
  expect(mockQuery.mock.calls[0][1][8]).toBeNull();
  expect(res.status).toHaveBeenCalledWith(201);
  expect(next).not.toHaveBeenCalled();
  mockQuery.mockClear();
  await quotes.createQuote(req({...base,valid_until:'2030-02-31'}),res,next);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});
test('clearing expiry is explicit; an omitted expiry preserves the date',async()=>{
  const res=response(),next=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[{...base,valid_until:'2030-01-01'}]})
    .mockResolvedValueOnce({rows:[base]});
  await quotes.updateQuote(req({valid_until:''}),res,next);
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls[1][1][7]).toBeNull();
  mockQuery.mockClear();
  mockQuery.mockResolvedValueOnce({rows:[{...base,valid_until:'2030-01-01'}]})
    .mockResolvedValueOnce({rows:[base]});
  await quotes.updateQuote(req({title:'Updated'}),res,next);
  expect(mockQuery.mock.calls[1][1][7]).toBe('2030-01-01');
});
test('unchanged draft save never issues a write',async()=>{
  const res=response(),next=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[base]});
  await quotes.updateQuote(req({title:base.title}),res,next);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
});
test('permanent delete is state-guarded at the mutation',async()=>{
  const res=response(),next=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[],rowCount:0});
  await quotes.deleteQuote(req(),res,next);
  expect(mockQuery.mock.calls[0][0]).toContain("AND status='draft'");
  expect(res.status).toHaveBeenCalledWith(404);
});
test('recorded decline succeeds despite owner lookup failure; replay returns recorded decision',async()=>{
  const res=response(),next=jest.fn();
  const sent={...base,status:'sent',not_expired:true};
  const declined={...base,status:'declined',response_by_name:'Fixture name',responded_at:'2030-01-01'};
  mockQuery.mockResolvedValueOnce({rows:[sent]}).mockResolvedValueOnce({rows:[declined]})
    .mockRejectedValueOnce(Error('fixture lookup failure'));
  await quotes.respondToQuote(req({response:'declined',responderName:'Fixture name'}),res,next);
  expect(res.json).toHaveBeenCalledWith(declined);
  expect(next).not.toHaveBeenCalled();
  mockQuery.mockClear();
  mockQuery.mockResolvedValueOnce({rows:[declined]});
  await quotes.respondToQuote(req({response:'declined',responderName:'Fixture name'}),res,next);
  expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({status:'declined'}));
  expect(mockQuery).toHaveBeenCalledTimes(1);
});
test('expired quote is refused without write',async()=>{
  const res=response(),next=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[{...base,status:'sent',not_expired:false}]});
  await quotes.respondToQuote(req({response:'declined',responderName:'Fixture name'}),res,next);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'quote_expired'}));
  expect(mockQuery).toHaveBeenCalledTimes(1);
});
test('quote list search is scoped and pagination count reuses predicate',async()=>{
  const res=response(),next=jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[base]}).mockResolvedValueOnce({rows:[{count:'41',currency_code:'USD'}]});
  await quotes.listQuotes({...req(),query:{search:'Fixture',offset:'40',limit:'20'}},res,next);
  expect(mockQuery.mock.calls[0][1]).toEqual(['3','%Fixture%',20,40]);
  expect(mockQuery.mock.calls[1][1]).toEqual(['3','%Fixture%']);
  expect(mockQuery.mock.calls[1][0]).toContain('WHERE business_id = $1 AND');
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({total:41}));
});

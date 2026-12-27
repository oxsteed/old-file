'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Run the actual logger and middleware in separate synthetic child
// processes so both production NDJSON and development output are tested,
// unmocked and without accessing persisted logs or external services.
const fixture = `
const { errorHandler, AppError } = require('./middleware/errorHandler');
const logger = require('./utils/logger');
const cases = [
  {
    req: { method:'GET', path:'/evidence/download', originalUrl:'/api/credit/disputes/abc/evidence/download?sig=fixture-signature-secret&exp=99999999', query:{sig:'fixture-signature-secret',exp:'99999999', q:'private-search-fixture',nested:{other:'private-nested-fixture'}}, correlationId:'req-evidence',user:{id:'synthetic-user'} },
    err: new AppError('Invalid evidence link',403,'evidence_link_invalid'),
  },
  {
    req: { method:'GET', path:'/orders/track/fixture-path-capability', originalUrl:'/api/food/orders/track/fixture-path-capability?foo=other-query-private', query:{foo:'other-query-private'},id:'req-tracking' },
    err: new AppError('Not found',404,'not_found'),
  },
  {
    req: { method:'GET', path:'/api/search?email=fixture-email@example.invalid',query:{q:'private-search-fixture',email:'fixture-email@example.invalid',otp:'729104'},requestId:'req-validation' },
    err: Object.assign(new Error('fixture validator message includes private-search-fixture'), {name:'ValidationError',details:[{path:['q'],message:'invalid private-search-fixture'},{path:['otp'],message:'invalid 729104'}]}),
  },
  {
    req: { method:'GET', path:'/api/ordinary/123', query:{q:'timeout-private-query'},correlationId:'req-timeout' },
    err: Object.assign(new Error('statement timeout timeout-private-query'),{code:'57014'}),
  },
  {
    req: { method:'GET', path:'/api/ordinary/456',query:{q:'unexpected-private-query'},id:'req-unexpected' },
    err: new Error('unexpected-private-query'),
  },
];
const responses=[];
for (const {req,err} of cases) {
  const headers={}; const handlers={};
  const res={statusCode:200,set:(name,value)=>{headers[name]=value;return res;},on:(name,fn)=>handlers[name]=fn,status:(status)=>{res.statusCode=status;return res;},json:(body)=>{responses.push({status:res.statusCode,body,headers});return res;}};
  logger.requestMiddleware()(req,res,()=>{});
  errorHandler(err,req,res,()=>{});
  handlers.finish();
}
const successHandlers={};
logger.requestMiddleware()(
  {method:'GET',originalUrl:'/api/food/orders/track/success-path-private?sig=success-query-private'},
  {statusCode:200,on:(name,fn)=>{successHandlers[name]=fn;}},
  ()=>{},
);
successHandlers.finish();
process.stdout.write('\\nFIXTURE_RESPONSES='+JSON.stringify(responses));
`;

function invoke(mode) {
  const result=spawnSync(process.execPath,['-e',fixture],{
    cwd:path.join(__dirname,'..'),
    env:{...process.env,NODE_ENV:mode,LOG_LEVEL:'info'},
    encoding:'utf8',timeout:10000,
  });
  expect(result.status).toBe(0);
  const split=result.stdout.indexOf('FIXTURE_RESPONSES=');
  expect(split).toBeGreaterThan(0);
  return {logs:result.stderr+result.stdout.slice(0,split),responses:JSON.parse(result.stdout.slice(split+'FIXTURE_RESPONSES='.length))};
}

test.each(['production','development'])('%s error/request telemetry excludes raw query values, echoed errors and path capability',mode=>{
  const {logs,responses}=invoke(mode);
  for(const secret of [
    'fixture-signature-secret','99999999','private-search-fixture','private-nested-fixture',
    'fixture-path-capability','other-query-private','fixture-email@example.invalid','729104',
    'timeout-private-query','unexpected-private-query','success-path-private','success-query-private',
  ]) expect(logs).not.toContain(secret);
  expect(logs).toContain('/api/credit/disputes/abc/evidence/download');
  expect(logs).toContain('/api/food/orders/track/:redacted');
  expect(logs).toContain('/api/search');
  expect(logs).toContain('req-validation');
  expect(logs).toContain('synthetic-user');
  expect(logs).toContain('HTTP 403: evidence_link_invalid');
  expect(logs).toContain('HTTP 400: validation_failed');
  expect(logs).toContain('HTTP 503: db_statement_timeout');
  expect(logs).toContain('ValidationError');
  expect(logs).not.toMatch(/"query"\s*:/);
  expect(responses).toHaveLength(5);
});

test.each(['production','development'])('%s exact response status, message, validation fields, retry and debug contracts remain',mode=>{
  const {responses}=invoke(mode);
  const [evidence,tracking,validation,timeout,unexpected]=responses;
  expect(evidence).toMatchObject({status:403,body:{error:'Invalid evidence link',code:'evidence_link_invalid',status:403,requestId:'req-evidence'}});
  expect(tracking).toMatchObject({status:404,body:{error:'Not found',code:'not_found',status:404,requestId:'req-tracking'}});
  expect(validation).toMatchObject({status:400,body:{error:'Validation failed',code:'validation_failed',status:400,requestId:'req-validation',fields:{q:'invalid private-search-fixture',otp:'invalid 729104'}}});
  expect(timeout).toMatchObject({status:503,headers:{'Retry-After':'5'},body:{error:'Service temporarily unavailable. Please retry shortly.',code:'db_statement_timeout',status:503,requestId:'req-timeout'}});
  expect(unexpected).toMatchObject({status:500,body:{error:mode==='development'?'unexpected-private-query':'Internal server error',code:'internal_error',status:500,requestId:'req-unexpected'}});
  expect(evidence.body.debug).toBeUndefined();
  if(mode==='development'){
    expect(validation.body.debug).toMatchObject({name:'ValidationError',message:'fixture validator message includes private-search-fixture',stack:expect.any(String)});
    expect(unexpected.body.debug).toMatchObject({name:'Error',message:'unexpected-private-query',stack:expect.any(String)});
  }else{
    expect(validation.body.debug).toBeUndefined();
    expect(unexpected.body.debug).toBeUndefined();
  }
  for(const response of responses) expect(Number.isFinite(Date.parse(response.body.timestamp))).toBe(true);
});

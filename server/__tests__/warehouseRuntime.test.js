'use strict';

const { createWarehouseRuntime }=require('../services/warehouseRuntime');
const { EventEmitter }=require('node:events');

const primary='postgresql://app@db/oxsteed?sslmode=disable';
const operator='postgresql://oxsteed_wms_operator@db/oxsteed?sslmode=disable';
const valid={NODE_ENV:'test',DATABASE_URL:primary,WMS_RUNTIME_ENABLED:'true',WMS_OPERATOR_DATABASE_URL:operator};

function harness(env, ready) {
  const client={query:jest.fn().mockResolvedValueOnce({rows:[{ready}]}).mockResolvedValue({rows:[{fixture:1}]}),
    release:jest.fn()};
  const ctor=jest.fn();
  class Pool extends EventEmitter {
    constructor(config){super();ctor(config);}
    async connect(){return client;}
    async end(){}
  }
  const runtime=createWarehouseRuntime('operator',env,Pool);
  const res={set:jest.fn().mockReturnThis(),status:jest.fn().mockReturnThis(),json:jest.fn()};
  const next=jest.fn();
  return {runtime,res,next,ctor,client};
}

test.each([
  { ...valid,WMS_RUNTIME_ENABLED:'false' },
  { ...valid,WMS_RUNTIME_ENABLED:'1' },
  { ...valid,WMS_OPERATOR_DATABASE_URL:'' },
  { ...valid,WMS_OPERATOR_DATABASE_URL:primary },
  { ...valid,WMS_OPERATOR_DATABASE_URL:operator.replace('/oxsteed?','/wrong?') },
  { ...valid,WMS_OPERATOR_DATABASE_URL:operator.replace('@db/','@external/'), },
  { ...valid,WMS_OPERATOR_DATABASE_URL:operator+'&options=unsafe' },
])('closed, absent or mis-scoped WMS config does not touch any database',async env=>{
  const {runtime,res,next,ctor}=harness(env,true);
  runtime.guard({},res,next);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith({code:'wms_pending'});
  expect(next).not.toHaveBeenCalled();
  await expect(runtime.pool.query('SELECT secret')).rejects.toMatchObject({status:503,code:'wms_pending'});
  expect(ctor).not.toHaveBeenCalled();
});

test('role/schema readiness is checked before any operation and a failed session is discarded',async()=>{
  const {runtime,ctor,client}=harness(valid,false);
  await expect(runtime.pool.query('SELECT never')).rejects.toMatchObject({status:503,code:'wms_pending'});
  expect(ctor).toHaveBeenCalledTimes(1);
  expect(client.query).toHaveBeenCalledTimes(1);
  expect(client.query.mock.calls[0][1][0]).toBe('oxsteed_wms_operator');
  expect(client.release).toHaveBeenCalledWith(true);
  await runtime.close();
});

test('valid runtime uses a single dedicated connection with guarded search path',async()=>{
  const {runtime,ctor,client,res,next}=harness(valid,true);
  runtime.guard({},res,next);
  expect(next).toHaveBeenCalledTimes(1);
  expect(ctor).not.toHaveBeenCalled();
  expect(await runtime.pool.query('SELECT $1',[1])).toEqual({rows:[{fixture:1}]});
  expect(ctor.mock.calls[0][0]).toMatchObject({max:3,options:'-c search_path=pg_catalog,public,pg_temp'});
  expect(client.query.mock.calls[1]).toEqual(['SELECT $1',[1]]);
  expect(client.release).toHaveBeenCalledWith();
  await runtime.close();
});

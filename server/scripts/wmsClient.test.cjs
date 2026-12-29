'use strict';
// Run only with scripts/test-wms-foundation.sh --client on an isolated host.
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {Pool}=require('pg');
const express=require('express');
const socket=process.env.WMS_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test'&&/^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/.test(socket));
const pool=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:4});
const database=require.resolve('../db');
require.cache[database]={id:database,filename:database,loaded:true,exports:pool};
const checks=require('./wmsClientChecks.cjs');
let fixture;
after(()=>pool.end());

test('separate connections serialize client requests, approvals and unpriced day snapshots',async()=>{
  fixture=await checks({pool,concurrent:true});
});

test('actual socket login principals are distinct and fail closed on privilege drift',async()=>{
  await require('./wmsRuntimeChecks.cjs')({pool,fixture});
});

test('client handoff through the mounted Warehousing page on desktop and 320px RTL',
  {skip:process.env.WMS_SKIP_BROWSER==='1'},async()=>{
    const app=express();
    const viewer={id:fixture.owner,role:'customer',logistics_role:'business_buyer'};
    app.use(express.json());
    app.use((req,res,next)=>{req.user=viewer;next();});
    app.use('/api/logistics/warehouse-clients',require('../routes/warehouseClient')(pool));
    app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code}));
    await require('../../client/scripts/wmsClientMounted.cjs')({app,viewer,...fixture});
    const result=await require('../services/warehouseCustodyService').inboundWindows(pool,
      {userId:fixture.operator,country:'HT'},fixture.site);
    assert.equal(result.windows.length,2);
  });

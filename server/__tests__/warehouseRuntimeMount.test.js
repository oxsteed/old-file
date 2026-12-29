'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../middleware/auth',()=>({
  ...jest.requireActual('../middleware/auth'),
  requireAuth:(req,res,next)=>req.user?next():res.sendStatus(401),
}));
const express=require('express');
const request=require('supertest');
const db=require('../db');
const app=express();
app.use(express.json());
app.use((req,res,next)=>{
  const role=req.get('x-fixture-role');
  if(role)req.user={id:'00000000-0000-4000-8000-000000000001',role:'employee',logistics_role:role};
  next();
});
app.use('/api/logistics',require('../routes/logistics'));

const old=process.env.WMS_RUNTIME_ENABLED;
beforeEach(()=>{delete process.env.WMS_RUNTIME_ENABLED;db.query.mockReset();});
afterAll(()=>{if(old===undefined)delete process.env.WMS_RUNTIME_ENABLED;else process.env.WMS_RUNTIME_ENABLED=old;});

test.each([
  ['warehouse-custody','warehouse_operator','commands'],
  ['warehouse-clients','business_buyer','windows'],
])('actual %s mount refuses all staged data operations with default-off runtime',async(path,role,action)=>{
  const root='/api/logistics/'+path;
  await request(app).get(root).expect(401);
  expect(db.query).not.toHaveBeenCalled();
  db.query.mockResolvedValue({rows:[{country:'HT'}]});
  for(const res of [
    await request(app).get(root).set('x-fixture-role',role),
    await request(app).post(root+'/arbitrary/'+action).set('x-fixture-role',role).send({}),
  ]){
    expect(res.status).toBe(503);
    expect(res.body).toEqual({code:'wms_pending'});
    expect(res.headers['cache-control']).toMatch(/no-store/);
  }
  expect(db.query.mock.calls).toHaveLength(2); // upstream country reads only
  expect(db.query.mock.calls.every(([sql])=>!/wms_/i.test(sql))).toBe(true);
});

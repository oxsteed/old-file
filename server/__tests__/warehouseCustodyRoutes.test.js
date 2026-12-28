'use strict';

// Keep the real Logistics mount, role model, country gate and controller.
// The disposable database harness covers the full transaction separately.
jest.mock('../db', () => ({query:jest.fn()}));
jest.mock('../middleware/auth', () => ({
  ...jest.requireActual('../middleware/auth'),
  requireAuth: (req,res,next)=>req.user ? next() : res.sendStatus(401),
}));
const express = require('express');
const request = require('supertest');
const db = require('../db');
const logistics = require('../routes/logistics');

const root = '/api/logistics/warehouse-custody';
const app = express();
app.use(express.json());
app.use((req,res,next)=>{
  const role=req.get('x-synthetic-role');
  if(role)req.user={id:'fixture',role:'employee',logistics_role:role};
  next();
});
app.use('/api/logistics',logistics);
beforeEach(()=>db.query.mockReset());

test('anonymous, buyer and sourcing users cannot open the custody room',async()=>{
  await request(app).get(root).expect(401);
  await request(app).post(root+'/arbitrary/outbound/search').send({order:null,after:null}).expect(401);
  for(const role of ['business_buyer','sourcing_operator']){
    await request(app).get(root).set('x-synthetic-role',role).expect(403);
    await request(app).post(root+'/arbitrary/commands').set('x-synthetic-role',role).send({}).expect(403);
    await request(app).post(root+'/arbitrary/outbound/search').set('x-synthetic-role',role).send({order:null,after:null}).expect(403);
    await request(app).get(root+'/arbitrary/receiving/setup').set('x-synthetic-role',role).expect(403);
    await request(app).post(root+'/arbitrary/items/directory').set('x-synthetic-role',role).send({search:'',after:null}).expect(403);
    await request(app).post(root+'/arbitrary/items/scan').set('x-synthetic-role',role).send({barcode:'ABC'}).expect(403);
    await request(app).post(root+'/arbitrary/containers/directory').set('x-synthetic-role',role).send({after:null,bucket:null}).expect(403);
    await request(app).post(root+'/arbitrary/containers/scan').set('x-synthetic-role',role).send({code:'X',bucket:null}).expect(403);
    await request(app).post(root+'/arbitrary/balances/search').set('x-synthetic-role',role).send({search:'',after:null}).expect(403);
    await request(app).get(root+'/arbitrary/containers/arbitrary/destinations/arbitrary').set('x-synthetic-role',role).expect(403);
  }
  expect(db.query).not.toHaveBeenCalled();
});
test('staff still need a country on file and a real assignment',async()=>{
  db.query.mockResolvedValueOnce({rows:[]});
  await request(app).get(root+'?country=HT').set('x-synthetic-role','warehouse_operator').expect(428);
  db.query.mockResolvedValueOnce({rows:[{country:'HT'}]}).mockResolvedValueOnce({rows:[]});
  const res=await request(app).get(root+'?country=US').set('x-synthetic-role','logistics_coordinator').expect(200);
  expect(res.body.data).toEqual([]);
  expect(res.headers['cache-control']).toMatch(/no-store/);
  expect(db.query.mock.calls.at(-1)[1]).toEqual(['fixture','HT']);
});
test('staged schema absence never reports a successful empty warehouse',async()=>{
  db.query.mockResolvedValueOnce({rows:[{country:'HT'}]}).mockRejectedValueOnce({code:'42P01'});
  const res=await request(app).get(root).set('x-synthetic-role','warehouse_operator').expect(503);
  expect(res.body).toEqual({code:'wms_pending'});
});

test('outbound reads and commands cannot supply their own country',async()=>{
  for(const action of ['outbound/search','commands']){
    db.query.mockResolvedValueOnce({rows:[]});
    await request(app).post(root+'/arbitrary/'+action+'?country=HT').set('x-synthetic-role','warehouse_operator')
      .set('x-buyer-country','HT').send({country:'HT'}).expect(428);
  }
  expect(db.query).toHaveBeenCalledTimes(2);
});

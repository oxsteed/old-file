'use strict';
const { buildCartApprovalSnapshot, cartApprovalRevision } = require('../services/cartApprovalRevision');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const ctrl = require('../controllers/sharedCartsController');
const cart = {id:'c',name:'List',description:'Parts',currency:'USD'};
const item = {id:'i',product_id:'p',product_name:'Bolt',quantity:1,unit_price_cents:123,notes:null,is_available:true,is_active:true};
const share = {id:'s',cart_id:'c',customer_id:'buyer',shared_by:'seller'};
const snapshot = rows => buildCartApprovalSnapshot(cart,rows);
const revision = rows => cartApprovalRevision(snapshot(rows), share.id, share.customer_id);
beforeEach(resetMocks);
test('revision binds available item identities, quantities, prices, notes and currency',()=>{
  expect(revision([item])).not.toBe(revision([{...item,quantity:2}]));
  expect(revision([item])).not.toBe(cartApprovalRevision(snapshot([item]),share.id,'other-buyer'));
  expect(revision([item])).not.toBe(cartApprovalRevision(snapshot([item]),'other-share',share.customer_id));
  expect(revision([item])).not.toBe(revision([{...item,unit_price_cents:999}]));
  expect(revision([item])).not.toBe(revision([{...item,is_available:false}]));
  expect(revision([item])).not.toBe(cartApprovalRevision(buildCartApprovalSnapshot({...cart,currency:'CAD'},[item]),share.id,share.customer_id));
  const other = {...item,id:'j'};
  expect(revision([other,item])).toBe(revision([item,other]));
});
function app() {
  const a=express();
  a.use(express.json());
  a.use((req,_res,next)=>{req.user={id:'buyer'};next();});
  a.post('/share/:shareToken/approve',ctrl.approveCart);
  return a;
}
function mock(rows, existing=[]) {
  mockQuery.mockImplementation(async sql => {
    if (/FROM shared_carts sc/.test(sql)) return {rows:[share]};
    if (/SELECT id, name, description, currency FROM shopping_carts/.test(sql)) return {rows:[cart]};
    if (/FROM shopping_cart_items sci JOIN marketplace_products/.test(sql)) return {rows};
    if (/FROM cart_approvals/.test(sql)) return {rows:existing};
    if (/INSERT INTO cart_approvals/.test(sql)) return {rows:[{id:'approved',status:'approved'}]};
    return {rows:[]};
  });
}
test('changed or missing revision fails closed; current revision records the exact snapshot',async()=>{
  mock([{...item,quantity:2}]);
  const stale=await request(app()).post('/share/token/approve').send({reviewRevision:revision([item])});
  expect(stale.status).toBe(409);
  expect(stale.body.code).toBe('shared_cart_review_required');
  expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO cart_approvals/.test(sql))).toBe(false);
  const fresh=await request(app()).post('/share/token/approve').send({reviewRevision:revision([{...item,quantity:2}])});
  expect(fresh.status).toBe(200);
  const insert=mockQuery.mock.calls.find(([sql])=>/INSERT INTO cart_approvals/.test(sql));
  expect(insert[1][4]).toBe(revision([{...item,quantity:2}]));
  expect(insert[1]).toHaveLength(5);
  expect(insert[0]).not.toContain('review_snapshot');
});
test('replay of the same revision returns existing approval',async()=>{
  mock([item],[{id:'a',status:'approved'}]);
  const result=await request(app()).post('/share/token/approve').send({reviewRevision:revision([item])});
  expect(result.status).toBe(200);
  expect(result.body.replayed).toBe(true);
  expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO cart_approvals/.test(sql))).toBe(false);
});

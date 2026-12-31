'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const {
  replyToReview,
  deleteReply,
  listReviews,
} = require('../controllers/businessReviewManagementController');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'user-123' };
    next();
  });
  app.get('/api/businesses/:businessId/reviews-manage', listReviews);
  app.post('/api/businesses/:businessId/reviews-manage/:reviewId/reply', replyToReview);
  app.delete('/api/businesses/:businessId/reviews-manage/:reviewId/reply', deleteReply);
  app.use(errorHandler);
  return app;
}

beforeEach(() => resetMocks());

describe('business review management backend wiring', () => {
  test('accepts the web client reply payload and self-heals reply columns', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'review-1', response: 'Thanks for the feedback' }] });

    const res = await request(buildApp())
      .post('/api/businesses/12/reviews-manage/review-1/reply')
      .send({ reply: 'Thanks for the feedback' });

    expect(res.status).toBe(200);
    expect(res.body.review.response).toBe('Thanks for the feedback');
    expect(mockQuery.mock.calls[1][0]).toMatch(/ADD COLUMN IF NOT EXISTS owner_reply_at/);
    expect(mockQuery.mock.calls[2][0]).toMatch(/SET response=\$1, owner_reply_at=NOW\(\)/);
    expect(mockQuery.mock.calls[2][1][0]).toBe('Thanks for the feedback');
  });

  test('deletes an owner reply instead of routing to a missing handler', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'review-1', response: null }] });

    const res = await request(buildApp())
      .delete('/api/businesses/12/reviews-manage/review-1/reply');

    expect(res.status).toBe(200);
    expect(res.body.review.response).toBeNull();
    expect(mockQuery.mock.calls[2][0]).toMatch(/SET response=NULL/);
  });

  test('applies replied and unreplied filters against stored replies', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'review-1', response: 'Thank you' }] })
      .mockResolvedValueOnce({ rows: [{ count: '1' }] });

    const res = await request(buildApp())
      .get('/api/businesses/12/reviews-manage?replied=true');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(mockQuery.mock.calls[2][0]).toMatch(/NULLIF\(BTRIM\(r.response\), ''\) IS NOT NULL/);
  });
});

describe('externally managed standard review schema', () => {
  test('uses the canonical case-sensitive AppError module shared with the middleware',()=>{
    const fs=require('node:fs'),path=require('node:path');
    const source=fs.readFileSync(path.join(__dirname,'../controllers/businessReviewManagementController.js'),'utf8');
    expect(source).toContain("require('../utils/appError')");
    expect(require('../middleware/errorHandler').AppError).toBe(require('../utils/appError'));
  });

  let previous;
  beforeEach(() => {
    previous = process.env.OXSTEED_EXTERNAL_RUNTIME_SCHEMA;
    process.env.OXSTEED_EXTERNAL_RUNTIME_SCHEMA = 'true';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.OXSTEED_EXTERNAL_RUNTIME_SCHEMA;
    else process.env.OXSTEED_EXTERNAL_RUNTIME_SCHEMA = previous;
  });
  test('valid catalog retains exact scoped update and never executes DDL',async()=>{
    mockQuery.mockResolvedValueOnce({rows:[{ready:true}]})
      .mockResolvedValueOnce({rows:[{id:'review-1',response:'Thanks'}]});
    const res=await request(buildApp()).post('/api/businesses/12/reviews-manage/review-1/reply').send({reply:'Thanks'});
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][0]).toContain("n.nspname='public'");
    expect(mockQuery.mock.calls[0][0]).toContain("a.attname='owner_reply_at'");
    expect(mockQuery.mock.calls[1][0]).toMatch(/UPDATE public\.business_reviews SET response=\$1, owner_reply_at=NOW\(\)/);
    expect(mockQuery.mock.calls[1][1]).toEqual(['Thanks','review-1','12']);
    expect(mockQuery.mock.calls.every(([sql])=>!/\b(?:ALTER|CREATE|DROP)\s+TABLE\b/i.test(sql))).toBe(true);
  });
  test.each([
    ['get','/api/businesses/12/reviews-manage'],
    ['post','/api/businesses/12/reviews-manage/review-1/reply'],
    ['delete','/api/businesses/12/reviews-manage/review-1/reply'],
  ])('incompatible/missing schema refuses %s before any row access',async(method,url)=>{
    mockQuery.mockResolvedValueOnce({rows:[{ready:false}]});
    const req=request(buildApp())[method](url);
    const res=await (method==='post'?req.send({reply:'Thanks'}):req);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('business_review_schema_not_ready');
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toContain('pg_catalog.pg_class');
  });
});

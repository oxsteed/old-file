'use strict';
jest.unmock('../utils/transaction');

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/chatThreadAccess', () => ({
  ...jest.requireActual('../services/chatThreadAccess'), assertGuestInquiryAccess: jest.fn(),
}));
const scope = require('../services/chatThreadAccess');
const { reportGuestInquiry } = require('../controllers/guestInquiryReportController');
const { errorHandler } = require('../middleware/errorHandler');
const applicant = crypto.randomUUID(), inquiry = crypto.randomUUID(), report = crypto.randomUUID();
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { id: applicant }; next(); });
app.post('/guest-inquiries/:id/report', reportGuestInquiry);
app.use(errorHandler);
const post = (body, id = inquiry) => request(app).post(`/guest-inquiries/${id}/report`).send(body);
const payload = () => ({ reason:'harassment', description:'Fixture report',clientRequestId:crypto.randomUUID() });
beforeEach(() => { resetMocks(); scope.assertGuestInquiryAccess.mockReset(); });

test('report fails closed before any moderation write on denied guest scope', async () => {
  scope.assertGuestInquiryAccess.mockResolvedValue(null);
  const response=await post(payload());
  expect(response.status).toBe(404);
  expect(scope.assertGuestInquiryAccess).toHaveBeenCalledWith(applicant,inquiry,'view',expect.objectContaining({client:expect.anything(),lock:true}));
  expect(mockQuery.mock.calls.map(([sql])=>sql)).toEqual(['BEGIN','ROLLBACK']);
});

test('invalid request or lack of deliberate reason never touches DB', async () => {
  expect((await post({...payload(),reason:undefined})).status).toBe(400);
  expect((await post({...payload(),clientRequestId:'not-a-uuid'})).status).toBe(400);
  expect((await post({...payload(),description:{message:'invalid'}})).status).toBe(400);
  expect((await post(payload(),'not-an-inquiry')).status).toBe(404);
  expect(scope.assertGuestInquiryAccess).not.toHaveBeenCalled();
  expect(mockQuery).not.toHaveBeenCalled();
});

test('report stores target as guest inquiry without copying private guest fields', async () => {
  const body=payload();
  scope.assertGuestInquiryAccess.mockResolvedValue({id:inquiry,guest_email:'private@example.invalid',message:'private synthetic body'});
  mockQuery.mockImplementation(async(sql) => ({
    rows: sql.includes('INSERT INTO content_reports') ? [{id:report}] : [],
  }));
  const response=await post({...body,reportedUserId:'irrelevant attacker input',message:'untrusted transcript'});
  expect(response.status).toBe(201);
  expect(response.body).toEqual({success:true,reportId:report,idempotent:false});
  const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('INSERT INTO content_reports'));
  expect(sql).toContain("'guest_inquiry'");
  expect(sql).toContain("VALUES ($1,NULL,");
  expect(params).toEqual([applicant,inquiry,body.reason,body.description,body.clientRequestId]);
  expect(mockQuery.mock.calls.at(-1)[0]).toBe('COMMIT');
});

test('same request token on other resource or with changed payload conflicts without leaking prior ID', async () => {
  const body=payload();
  scope.assertGuestInquiryAccess.mockResolvedValue({id:inquiry});
  mockQuery.mockImplementation(async sql=>({
    rows: sql.includes('client_request_id=$2') ? [{id:report,target_type:'guest_inquiry',target_id:crypto.randomUUID(),reason:body.reason,description:body.description}] : [],
  }));
  const foreign=await post(body);
  expect(foreign.status).toBe(409);
  expect(foreign.body).not.toHaveProperty('reportId');
  mockQuery.mockImplementation(async sql=>({
    rows: sql.includes('client_request_id=$2') ? [{id:report,target_type:'guest_inquiry',target_id:inquiry,reason:body.reason,description:'Changed details'}] : [],
  }));
  expect((await post(body)).status).toBe(409);
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO content_reports'))).toBe(false);
});

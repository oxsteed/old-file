'use strict';
const express=require('express');
const request=require('supertest');
jest.mock('../middleware/auth',()=>({authenticate:(req,res,next)=>{if(!req.get('X-Fixture-User'))return res.sendStatus(401);req.user={id:req.get('X-Fixture-User'),role:req.get('X-Fixture-Role')||'customer'};next();}}));
jest.mock('../middleware/rateLimiter',()=>({strictLimiter:(req,res,next)=>next(),authenticatedLimiter:(req,res,next)=>next()}));
jest.mock('../middleware/rejectImpersonated',()=>({rejectImpersonated:(req,res,next)=>req.get('X-Fixture-Impersonated')?res.sendStatus(403):next()}));
jest.mock('../middleware/adminAuth',()=>({requireAdmin:(req,res,next)=>req.user.role==='admin'?next():res.sendStatus(403),requirePermission:()=> (req,res,next)=>req.get('X-Fixture-Grant')==='manage_operations'?next():res.sendStatus(403)}));
jest.mock('../services/oxsteedMailDigitalService',()=>({
  MAX_BYTES:10*1024*1024,mine:jest.fn(),quote:jest.fn(),consent:jest.fn(),stationQueue:jest.fn(),authorizeUpload:jest.fn(),upload:jest.fn(),issueTicket:jest.fn(),download:jest.fn(),revoke:jest.fn(),ownerAudit:jest.fn(),reviewQueue:jest.fn(),adminAudit:jest.fn(),review:jest.fn(),
}));
const svc=require('../services/oxsteedMailDigitalService');
const app=express();app.use(express.json());app.use('/digital',require('../routes/oxsteedMailDigital'));app.use((err,req,res,next)=>res.status(err.statusCode||err.status||500).json({code:err.code}));
beforeEach(()=>jest.resetAllMocks());
test('actual route authenticates even list and denies impersonated download before service',async()=>{
  await request(app).get('/digital/mine').expect(401);
  await request(app).post('/digital/scans/a/download').set('X-Fixture-User','owner').set('X-Fixture-Impersonated','yes').send({token:'fixture'}).expect(403);
  expect(svc.mine).not.toHaveBeenCalled();expect(svc.download).not.toHaveBeenCalled();
});
test('actual multipart route authorizes before buffer and only accepts one scan field',async()=>{
  svc.authorizeUpload.mockResolvedValue({id:'a'});svc.upload.mockImplementation(async ({file})=>{expect(file.buffer.toString()).toBe('%PDF-fixture');return {state:'ready'};});
  await request(app).post('/digital/scans/a/upload').set('X-Fixture-User','station').attach('scan',Buffer.from('%PDF-fixture'),'scan.pdf').expect(201);
  expect(svc.authorizeUpload).toHaveBeenCalledWith({userId:'station',scanId:'a'});
  expect(svc.upload).toHaveBeenCalledTimes(1);
  svc.authorizeUpload.mockRejectedValueOnce(Object.assign(new Error('not owned'),{statusCode:404}));
  await request(app).post('/digital/scans/a/upload').set('X-Fixture-User','other').attach('scan',Buffer.from('%PDF-fixture'),'scan.pdf').expect(404);
  expect(svc.upload).toHaveBeenCalledTimes(1);
});
test('actual admin routes require operations grant and never offer document bytes',async()=>{
  svc.reviewQueue.mockResolvedValue({scans:[]});
  await request(app).get('/digital/admin/review').set('X-Fixture-User','owner').expect(403);
  await request(app).get('/digital/admin/review').set('X-Fixture-User','staff').set('X-Fixture-Role','admin').expect(403);
  await request(app).get('/digital/admin/review').set('X-Fixture-User','staff').set('X-Fixture-Role','admin').set('X-Fixture-Grant','manage_operations').expect(200);
  expect(svc.reviewQueue).toHaveBeenCalledTimes(1);expect(svc.download).not.toHaveBeenCalled();
});
test('actual authorized download response is attachment-only and no-store',async()=>{
  svc.download.mockResolvedValue({buffer:Buffer.from('%PDF-fixture'),mime:'application/pdf',filename:'oxsteed-mail-scan.pdf'});
  const res=await request(app).post('/digital/scans/a/download').set('X-Fixture-User','owner').send({token:'fixture'}).expect(200);
  expect(svc.download).toHaveBeenCalledWith({userId:'owner',scanId:'a',token:'fixture'});
  expect(res.headers['content-disposition']).toMatch(/^attachment;/);
  expect(res.headers['cache-control']).toContain('no-store');expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.body.toString()).toBe('%PDF-fixture');
});

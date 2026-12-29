'use strict';
const express=require('express');
const request=require('supertest');
const mockPhone=jest.fn(async()=>[{patientCode:'SYNTHETIC'}]);
const mockCode=jest.fn(async()=>({patientCode:'SYNTHETIC'}));
const mockLog=jest.fn();
jest.mock('../services/clinicService',()=>({findPatientByPhone:mockPhone,findPatientByCode:mockCode,ClinicError:class extends Error{}}));
jest.mock('../utils/logger',()=>({error:mockLog}));
const controller=require('../controllers/clinicController');
const app=express();
app.use(express.json(),(req,res,next)=>{req.user={id:'synthetic-actor'};res.set('Cache-Control','private, no-store');next();});
app.post('/clinic/:clinicId/phone',controller.findPatientByPhone);
app.post('/clinic/:clinicId/code',controller.findPatientByCode);
beforeEach(()=>{mockPhone.mockClear();mockCode.mockClear();mockLog.mockClear();});
test.each([['phone','+50934567890',mockPhone],['code','P-00001',mockCode]])('exact %s accepts JSON only, rejects query/malformed/extra values',async(key,value,service)=>{
 const url='/clinic/synthetic-library/'+key;
 const valid=await request(app).post(url).set('Content-Type','application/json').send(JSON.stringify({[key]:value})).expect(200);
 expect(valid.headers['cache-control']).toBe('private, no-store');
 expect(service).toHaveBeenCalledWith('synthetic-library','synthetic-actor',value);
 for(const body of [{}, {[key]:[]}, {[key]:123}, {[key]:''}, {[key]:'x'.repeat(65)}, {[key]:value,extra:'private'}]){
   await request(app).post(url).set('Content-Type','application/json').send(JSON.stringify(body)).expect(400);
 }
 await request(app).post(url).query({[key]:value}).set('Content-Type','application/json').send(JSON.stringify({[key]:value})).expect(400);
 await request(app).post(url).set('Content-Type','application/x-www-form-urlencoded').send(key+'='+encodeURIComponent(value)).expect(400);
 expect(service).toHaveBeenCalledTimes(1);
});
test('unexpected database error text never reaches clinic response or logger',async()=>{
 mockPhone.mockRejectedValueOnce(new Error('PRIVATE SYNTHETIC DIAGNOSIS'));
 const r=await request(app).post('/clinic/synthetic-library/phone').set('Content-Type','application/json').send(JSON.stringify({phone:'+50934567890'})).expect(500);
 expect(JSON.stringify(r.body)).not.toContain('PRIVATE');
 expect(mockLog.mock.calls).toEqual([['Clinic request failed']]);
});

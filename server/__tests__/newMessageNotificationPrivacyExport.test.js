'use strict';
jest.mock('../security/newMessageNotificationEncryption',()=>{
 const actual=jest.requireActual('../security/newMessageNotificationEncryption');
 return {...actual,READ_NEW_MESSAGE_NOTIFICATIONS:true,contentProjection:(a='')=>actual.contentProjection(a,true),
   present:(row,user)=>actual.present(row,user,true)};
});
jest.mock('../services/careers/privacy',()=>({exportData:jest.fn().mockResolvedValue({careers:{applications:[]}}),erase:jest.fn()}));
jest.mock('../services/customer360Privacy',()=>({exportData:jest.fn().mockResolvedValue({customer360_records:{}}),erase:jest.fn(),categories:jest.fn().mockResolvedValue([])}));
jest.mock('../services/access/privacy',()=>({exportData:jest.fn().mockResolvedValue({progressive_access_requests:[],progressive_access_grants:[],progressive_access_decisions:[]}),revokeForDeletion:jest.fn()}));
const {mockQuery,resetMocks}=require('./setup'),express=require('express'),request=require('supertest'),jwt=require('jsonwebtoken');
const routes=require('../routes/privacy'),tokenRevocation=require('../services/tokenRevocationService'),encryption=require('../security/newMessageNotificationEncryption');
const userId='7e3c0d42-54b8-4c0b-8c5c-1d8e9f0a1234',otherId='11111111-1111-4111-8111-111111111111';
const title='Synthetic encrypted notice title',body='Synthetic encrypted notice body';
function app(){const a=express();a.use(express.json());a.use('/privacy',routes);return a;}
function binary(response,callback){const chunks=[];response.on('data',c=>chunks.push(Buffer.from(c)));response.on('end',()=>callback(null,Buffer.concat(chunks)));}
function zipEntry(buffer,filename){
 const end=buffer.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));let cursor=buffer.readUInt32LE(end+16);
 for(let i=0;i<buffer.readUInt16LE(end+10);i++){
  const method=buffer.readUInt16LE(cursor+10),size=buffer.readUInt32LE(cursor+20),nl=buffer.readUInt16LE(cursor+28),el=buffer.readUInt16LE(cursor+30),cl=buffer.readUInt16LE(cursor+32),local=buffer.readUInt32LE(cursor+42),name=buffer.toString('utf8',cursor+46,cursor+46+nl);
  if(name===filename){const start=local+30+buffer.readUInt16LE(local+26)+buffer.readUInt16LE(local+28),bytes=buffer.subarray(start,start+size);return (method===8?require('node:zlib').inflateRawSync(bytes):bytes).toString('utf8');}
  cursor+=46+nl+el+cl;
 }
 throw Error('Missing expected ZIP member');
}
function item(){
 const row={id:'11',type:'new_message',user_id:userId,delivery_key:null,title,body},cipher=encryption.seal(row);
 return {id:11,type:row.type,title:null,body:null,is_read:false,created_at:new Date().toISOString(),
   _notification_id:11,_notification_owner_id:userId,_notification_type:row.type,_notification_delivery_key:null,
   _notification_title_encrypted:cipher.title_encrypted,_notification_body_encrypted:cipher.body_encrypted,_notification_version:2,_notification_erased:false};
}
function fixture(notification){
 mockQuery
   .mockResolvedValueOnce({rows:[{id:userId,email:'fixture@example.test',first_name:'Fixture',role:'customer',is_active:true,email_verified:false}]})
   .mockResolvedValueOnce({rows:[{id:'verification-1'}]})
   .mockResolvedValueOnce({rows:[{id:userId,first_name:'Fixture'}]});
 // Four base sections, the mandatory scoped message result, then eight
 // payment/invoice and extended-section results preceding notifications.
 for(let i=0;i<4;i++)mockQuery.mockResolvedValueOnce({rows:[]});
 mockQuery.mockResolvedValueOnce({rows:[{review_required:false,over_limit:false,rows:[]}]});
 for(let i=0;i<8;i++)mockQuery.mockResolvedValueOnce({rows:[]});
 mockQuery.mockResolvedValueOnce({rows:[notification]});
 for(let i=0;i<3;i++)mockQuery.mockResolvedValueOnce({rows:[]});
 mockQuery.mockResolvedValueOnce({rows:[{present:false}]}).mockResolvedValueOnce({rows:[]});
 for(let i=0;i<4;i++)mockQuery.mockResolvedValueOnce({rows:[]});
 // Marketplace fulfillment export is four additional, subject-scoped
 // reads before the one-use verification token is consumed.
 const {encrypt}=require('../utils/encryption');
 const parcelId='22222222-2222-4222-8222-222222222222';
 const context=(column,purpose)=>({table:'marketplace_shipments',rowId:parcelId,column,purpose});
 mockQuery.mockResolvedValueOnce({rows:[{id:parcelId,order_id:'42',suborder_id:'43',method:'pickup',carrier:null,
   tracking_encrypted:encrypt('SYNTHETIC-TRACK',context('tracking_encrypted','tokens')),
   pickup_location_encrypted:encrypt(JSON.stringify({business_name:'Fixture pickup'}),context('pickup_location_encrypted','address')),
   created_at:'2027-01-01T00:00:00Z',received_at:null}]});
 mockQuery.mockResolvedValueOnce({rows:[{shipment_id:parcelId,order_item_id:'44',quantity:1}]});
 mockQuery.mockResolvedValueOnce({rows:[]});
 mockQuery.mockResolvedValueOnce({rows:[]});
 mockQuery.mockResolvedValueOnce({rows:[{started:false}]}).mockResolvedValueOnce({rows:[{id:'verification-1'}]});
}
function get(){return request(app()).get('/privacy/export').set('Authorization','Bearer '+jwt.sign({typ:'access',sid:'test-session',id:userId,email:'fixture@example.test',role:'customer'},process.env.JWT_SECRET,{algorithm:'HS256'})).set('X-Export-Verification-Token','a'.repeat(64));}
let previous;
beforeEach(()=>{
 resetMocks();tokenRevocation.isRevoked.mockResolvedValue(false);
 process.env.EXPORT_VERIFICATION_SECRET='test-export-verification-secret';
 process.env.OXSTEED_KEK='8'.repeat(64);
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'noticeexport'}));
 previous=process.env.NODE_ENV;process.env.NODE_ENV='production';
});
afterEach(()=>{process.env.NODE_ENV=previous;});
test('actual privacy ZIP route exports own authenticated notification title/body, never sidecar or metadata',async()=>{
 fixture(item());const res=await get().buffer(true).parse(binary);
 expect(res.status).toBe(200);const csv=zipEntry(res.body,'notifications.csv');expect(csv).toContain(title);expect(csv).toContain(body);expect(csv).not.toContain('_notification_');expect(csv).not.toContain('v2.');
 const call=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM notifications'));expect(call[0]).toContain('WHERE user_id::text = $1');
 expect(call[0]).toContain('new_message_notification_envelopes');expect(call[1]).toEqual([userId]);
 const data=JSON.parse(zipEntry(res.body,'data.json'));
 expect(data.marketplace_shipments).toEqual([expect.objectContaining({tracking_number:'SYNTHETIC-TRACK',pickup_location:{business_name:'Fixture pickup'}})]);
 expect(data.marketplace_shipment_items).toEqual([{shipment_id:'22222222-2222-4222-8222-222222222222',order_item_id:'44',quantity:1}]);
 const parcel=data.marketplace_shipments[0];expect(parcel).not.toHaveProperty('tracking_encrypted');
 expect(parcel).not.toHaveProperty('pickup_location_encrypted');expect(parcel).not.toHaveProperty('pickup_code');
 const parcelCall=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM marketplace_shipments s JOIN marketplace_orders'));
 expect(parcelCall[0]).toContain('o.customer_id=$1');expect(parcelCall[1]).toEqual([userId]);
 expect(parcelCall[0]).not.toMatch(/pickup_code|client_key|request_hash|received_by|created_by/);
});
test.each(['wrong-owner','corrupt'])('strict notification export fails before ZIP or token consumption on %s',async(mode)=>{
 const row=item();if(mode==='wrong-owner')row._notification_owner_id=otherId;else row._notification_body_encrypted='bad';
 fixture(row);const res=await get();expect(res.status).toBe(500);expect(JSON.stringify(res.body)).not.toContain(body);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE privacy_export_verifications')&&sql.includes('consumed_at'))).toBe(false);
});

'use strict';
// Uses the actual locked AWS SDK signer and a fake request handler, never
// networking. The mounted Linux job separately runs the real local HTTPS
// endpoint and filesystem objects. No provider credentials are accepted.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {S3Client,PutObjectCommand,ListObjectsV2Command,GetObjectCommand,DeleteObjectCommand}=require('@aws-sdk/client-s3');
const {HttpResponse}=require('@smithy/protocol-http');
const {verifyS3Signature,assertSafeKey}=require('./practiceMountedLocalDependencies.cjs');
test('local S3 fixture verifies actual SDK signatures and rejects wrong credentials, mutated bucket or unsafe key',async()=>{
  const credentials={accessKeyId:'a'.repeat(32),secretAccessKey:'b'.repeat(64)};
  let count=0;
  const s3=new S3Client({region:'us-east-1',endpoint:'https://practice-store.test:9444',forcePathStyle:true,credentials,
    requestHandler:{handle:async request=>{
      const body=Buffer.from(request.body||'');
      const q=new URLSearchParams();for(const [key,value] of Object.entries(request.query||{})){
        if(Array.isArray(value))value.forEach(item=>q.append(key,item));else if(value!==undefined)q.append(key,value??'');
      }
      const req={method:request.method,url:request.path+(q.size?'?'+q:''),headers:request.headers};
      const secret={access:credentials.accessKeyId,secret:credentials.secretAccessKey};
      assert.ok(verifyS3Signature(req,body,secret));
      assert.ok(!verifyS3Signature(req,body,{...secret,secret:'c'.repeat(64)}));
      assert.ok(!verifyS3Signature({...req,url:req.url.replace('fixture-practice-bucket','foreign-bucket')},body,secret));
      count++;
      let response='';
      if(q.get('list-type')==='2')response='<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>';
      if(request.method==='GET'&&!q.has('list-type'))response='synthetic fixture bytes';
      return {response:new HttpResponse({statusCode:request.method==='DELETE'?204:200,
        headers:{'content-type':q.has('list-type')?'application/xml':'application/octet-stream'},body:Readable.from([Buffer.from(response)])})};
    }}});
  const Bucket='fixture-practice-bucket',Key='practice-worlds/89abcdef-0123-4567-89ab-cdef01234567/files/test.pdf';
  assert.doesNotThrow(()=>assertSafeKey(Key));assert.throws(()=>assertSafeKey(Key.replace('/files','/../files')));
  await s3.send(new PutObjectCommand({Bucket,Key,Body:Buffer.from('synthetic fixture bytes'),ContentType:'application/pdf'}));
  await s3.send(new ListObjectsV2Command({Bucket,Prefix:Key.split('/').slice(0,2).join('/')+'/',MaxKeys:1000}));
  const get=await s3.send(new GetObjectCommand({Bucket,Key}));assert.equal(await get.Body.transformToString(),'synthetic fixture bytes');
  await s3.send(new DeleteObjectCommand({Bucket,Key}));
  assert.equal(count,4);
});

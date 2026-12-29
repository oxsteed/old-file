'use strict';
// Disposable mounted CI only: loopback HTTPS origin proxy, bounded private
// S3-compatible filesystem emulator and hash-only safety endpoint. No external
// services, credentials, SDK provider calls, production data or DNS.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const https=require('node:https');
const http=require('node:http');
const net=require('node:net');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const hmac=(key,value)=>crypto.createHmac('sha256',key).update(value).digest();
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const rfc3986=v=>encodeURIComponent(v).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const BUCKET='fixture-practice-bucket';
const UUID='[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const KEY=new RegExp('^practice-worlds/'+UUID+'/[a-zA-Z0-9_./-]+$');
const PREFIX=new RegExp('^practice-worlds/'+UUID+'/$');
function fixtureObjectPath(root,key){return path.join(root,'objects',hash(key)+'.json');}
function assertSafeKey(key){assert.ok(KEY.test(key)&&!key.split('/').some(s=>s==='.'||s==='..'||!s));}
function canonicalQuery(url){
  return [...url.searchParams].map(([k,v])=>[rfc3986(k),rfc3986(v)]).sort(([a,av],[b,bv])=>a===b?(av<bv?-1:av>bv?1:0):a<b?-1:1).map(pair=>pair.join('=')).join('&');
}
function verifyS3Signature(req,body,{access,secret}){
  const auth=/^AWS4-HMAC-SHA256 Credential=([^/]+)\/([^/]+)\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([a-f0-9]{64})$/.exec(req.headers.authorization||'');
  if(!auth||!eq(auth[1],access)||auth[3]!=='us-east-1'||!/^[0-9]{8}$/.test(auth[2]))return false;
  const signed=auth[4].split(';');
  if(signed.join(';')!==[...new Set(signed)].sort().join(';')||!signed.includes('host')||!signed.includes('x-amz-date')||!signed.includes('x-amz-content-sha256'))return false;
  const date=req.headers['x-amz-date'],payload=req.headers['x-amz-content-sha256'];
  if(!/^\d{8}T\d{6}Z$/.test(date||'')||date.slice(0,8)!==auth[2]||!(payload==='UNSIGNED-PAYLOAD'||eq(payload,hash(body))))return false;
  const headers=signed.map(name=>{
    const value=req.headers[name]; if(typeof value!=='string')throw Error('missing signed header');
    return name+':'+value.trim().replace(/\s+/g,' ')+'\n';
  }).join('');
  const url=new URL(req.url,'https://practice-store.test:9444');
  const canonical=[req.method,url.pathname,canonicalQuery(url),headers,signed.join(';'),payload].join('\n');
  const scope=auth[2]+'/'+auth[3]+'/s3/aws4_request';
  const sign=[ 'AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n');
  const signing=hmac(hmac(hmac(hmac('AWS4'+secret,auth[2]),auth[3]),'s3'),'aws4_request');
  return eq(auth[5],crypto.createHmac('sha256',signing).update(sign).digest('hex'));
}
async function readBody(req,max=2*1024*1024){
  const chunks=[];let length=0;
  for await(const chunk of req){length+=chunk.length;if(length>max)throw Error('fixture request too large');chunks.push(chunk);}
  return Buffer.concat(chunks);
}
const xml=v=>String(v).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
function replyXml(res,status,body){res.writeHead(status,{'Content-Type':'application/xml'});res.end('<?xml version="1.0" encoding="UTF-8"?>'+body);}
function denyS3(res,status=403){replyXml(res,status,'<Error><Code>'+ (status===404?'NoSuchKey':'AccessDenied')+'</Code><Message>Fixture request denied</Message></Error>');}
function startS3(tls,root,credentials){
  fs.mkdirSync(path.join(root,'objects'),{recursive:true,mode:0o700});
  return https.createServer(tls,async(req,res)=>{
    try{
      const body=await readBody(req);
      if(!verifyS3Signature(req,body,credentials))return denyS3(res);
      const url=new URL(req.url,'https://practice-store.test:9444');
      const [bucket,...segments]=url.pathname.slice(1).split('/');
      if(bucket!==BUCKET)return denyS3(res);
      const key=segments.map(decodeURIComponent).join('/');
      if(req.method==='GET'&&url.searchParams.get('list-type')==='2'&&!key){
        const prefix=url.searchParams.get('prefix')||'';
        if(!PREFIX.test(prefix)||url.searchParams.has('continuation-token'))return denyS3(res);
        const list=fs.readdirSync(path.join(root,'objects')).filter(name=>/^[a-f0-9]{64}\.json$/.test(name))
          .map(name=>JSON.parse(fs.readFileSync(path.join(root,'objects',name),'utf8'))).filter(row=>row.key.startsWith(prefix)).sort((a,b)=>a.key.localeCompare(b.key));
        const limit=Number(url.searchParams.get('max-keys')||1000);
        if(!Number.isInteger(limit)||limit<1||limit>1000||list.length>limit)return denyS3(res);
        const entries=list.map(row=>'<Contents><Key>'+xml(row.key)+'</Key><LastModified>'+row.date+'</LastModified><Size>'+Buffer.from(row.body,'base64').length+'</Size><StorageClass>STANDARD</StorageClass><ETag>"'+hash(row.body)+'"</ETag></Contents>').join('');
        return replyXml(res,200,'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>'+BUCKET+'</Name><Prefix>'+xml(prefix)+'</Prefix><KeyCount>'+list.length+'</KeyCount><MaxKeys>'+limit+'</MaxKeys><IsTruncated>false</IsTruncated>'+entries+'</ListBucketResult>');
      }
      assertSafeKey(key);
      const location=fixtureObjectPath(root,key);
      if(req.method==='PUT'){
        fs.writeFileSync(location,JSON.stringify({key,body:body.toString('base64'),type:req.headers['content-type']||'application/octet-stream',date:new Date().toISOString()}),{mode:0o600});
        res.writeHead(200,{'ETag':'"'+hash(body)+'"'});return res.end();
      }
      if(req.method==='DELETE'){fs.rmSync(location,{force:true});res.writeHead(204);return res.end();}
      if(req.method==='GET'||req.method==='HEAD'){
        if(!fs.existsSync(location))return denyS3(res,404);
        const row=JSON.parse(fs.readFileSync(location,'utf8'));assert.equal(row.key,key);
        const bytes=Buffer.from(row.body,'base64');
        res.writeHead(200,{'Content-Type':row.type,'Content-Length':bytes.length,'Last-Modified':new Date(row.date).toUTCString()});
        return res.end(req.method==='HEAD'?undefined:bytes);
      }
      return denyS3(res);
    }catch{denyS3(res);}
  });
}
function startProxy(tls,originSecret){
  function headers(req){const h={...req.headers};delete h['x-origin-auth'];delete h['x-forwarded-for'];delete h['cf-ipcountry'];delete h['cf-connecting-ip'];return {...h,'x-origin-auth':originSecret,'x-forwarded-proto':'https','x-forwarded-for':'127.0.0.1','cf-ipcountry':'US','cf-connecting-ip':'127.0.0.1'};}
  const server=https.createServer(tls,(req,res)=>{
    const upstream=http.request({hostname:'127.0.0.1',port:5000,method:req.method,path:req.url,headers:headers(req)},incoming=>{
      res.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(res);
    });
    upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);
  });
  server.on('upgrade',(req,socket,head)=>{
    const upstream=net.connect({host:'127.0.0.1',port:5000},()=>{
      upstream.write(req.method+' '+req.url+' HTTP/1.1\r\n'+Object.entries(headers(req)).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n');
      if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());
  });
  return server;
}
function startHashSafety(tls,token,root){
  return https.createServer(tls,async(req,res)=>{
    try{
      if(req.method!=='POST'||req.url!=='/v1/scan'||!eq(req.headers.authorization,'Bearer '+token))throw Error('not allowed');
      const parsed=JSON.parse((await readBody(req,2048)).toString('utf8'));
      assert.deepEqual(Object.keys(parsed).sort(),['sha256','source']);
      assert.ok(/^[a-f0-9]{64}$/.test(parsed.sha256)&&parsed.source==='restaurant_media_upload');
      // Fixture hash only; never accept images, arbitrary payload or actual
      // vendor credentials. No claim of external CSAM certification.
      fs.appendFileSync(path.join(root,'hash-fixture-count'),'1\n',{mode:0o600});
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({match:false}));
    }catch{res.writeHead(403);res.end();}
  });
}
async function main(){
  const env=process.env;assert.ok(process.argv.includes('--run-disposable-local-dependencies')&&env.PRACTICE_NATIVE_DISPOSABLE==='true'
    &&env.PRACTICE_NO_EGRESS_NET===fs.readlinkSync('/proc/self/ns/net'));
  assert.equal(env.AWS_S3_BUCKET,BUCKET);assert.equal(env.AWS_S3_ENDPOINT,'https://practice-store.test:9444');
  assert.equal(env.CSAM_THORN_BASE_URL,'https://practice-store.test:9445');
  for(const key of ['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','CSAM_THORN_API_KEY','ORIGIN_SHARED_SECRET'])assert.ok(/^[a-f0-9]{32,64}$/.test(env[key]));
  const root=fs.realpathSync(env.PRACTICE_DISPOSABLE_ROOT);
  const tls={cert:fs.readFileSync(path.join(root,'fixture-cert.pem')),key:fs.readFileSync(path.join(root,'fixture-key.pem'))};
  const servers=[[startS3(tls,root,{access:env.AWS_ACCESS_KEY_ID,secret:env.AWS_SECRET_ACCESS_KEY}),9444],
    [startProxy(tls,env.ORIGIN_SHARED_SECRET),8443],[startHashSafety(tls,env.CSAM_THORN_API_KEY,root),9445]];
  for(const [server,port] of servers)await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  fs.writeFileSync(path.join(root,'local-dependencies-ready'),'ready',{mode:0o600});
}
if(require.main===module)main().catch(()=>{console.error('Local practice fixture dependencies refused');process.exit(1);});
module.exports={verifyS3Signature,fixtureObjectPath,assertSafeKey,canonicalQuery,BUCKET};

'use strict';
// Native disposable DB only. Storage and scanner are controlled synthetic
// doubles; HTTP multipart goes through the real controllers and SQL.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),express=require('express'),request=require('supertest'),sharp=require('sharp');
const url=new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV,'test');
assert.ok(['postgres:','postgresql:'].includes(url.protocol));
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
assert.equal(url.username,'oxsteed');
assert.match(url.pathname,/^\/restaurant_upload_[a-f0-9]{16}$/);
assert.ok(!url.hash && [...url.searchParams].every(([k,v])=>k==='sslmode'&&v==='disable') && url.searchParams.getAll('sslmode').length<=1);
const pool=require('../db'),storage=require('../utils/storage'),scan=require('../services/fileScanService');
const objects=new Map(),written=[],deleted=[];
storage.uploadFile=async(key,bytes)=>{written.push(key);objects.set(key,bytes);return key;};
storage.deleteFile=async key=>{deleted.push(key);objects.delete(key);};
storage.getSignedDownloadUrl=async key=>objects.has(key)?'https://example.invalid/private-fixture':null;
scan.scanBuffer=async()=>({clean:true,skipped:false,provider:'clamav'});
const photo=require('../controllers/restaurantMediaController'),video=require('../controllers/restaurantMediaVideoController');
const cleanup=require('../services/storageCleanupService');
const one=async(sql,args=[])=>(await pool.query(sql,args)).rows[0];
const makeUser=async()=>{
 const id=crypto.randomUUID();
 await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,email_verified,is_active,onboarding_completed,didit_status,didit_verified_at) VALUES($1,$2,'fixture','Synthetic','Audit',TRUE,TRUE,TRUE,'verified',NOW())",[id,id+'@example.invalid']);return id;
};
async function main(){
 assert.equal((await one("SELECT current_database() AS name")).name,url.pathname.slice(1));
 const user=await makeUser();
 const biz=await one("INSERT INTO businesses(user_id,business_name,business_kind,is_active,is_listed,setup_status) VALUES($1,'Synthetic restaurant','restaurant',TRUE,TRUE,'active') RETURNING id",[user]);
 const restaurant=await one("INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status,discovery_status) VALUES($1,$2,'Synthetic restaurant','active','visible') RETURNING id",[biz.id,user]);
 const app=express();
 app.use((req,res,next)=>{req.user={id:user};next();});
 app.post('/r/:restaurantId/photo',photo.photoUpload,photo.postRestaurantMediaPhoto);
 app.post('/r/:restaurantId/video',video.videoUploadHandler,video.postVideoUpload);
 app.get('/r/:restaurantId/mine',photo.listMyRestaurantMedia);
 app.use((err,req,res,next)=>res.status(err.statusCode||err.status||500).json({code:err.code||'error'}));
 const photoBytes=await sharp({create:{width:16,height:16,channels:3,background:'#abc'}}).jpeg().toBuffer();
 // Minimal ISO Base Media header for magic-byte detection only. No processing/provider invoked.
 const videoBytes=Buffer.from('00000018667479706d703432000000006d70343269736f6d','hex');
 const origConnect=pool.connect.bind(pool);
 let loseCommit=false;
 pool.connect=function(...args){
   if(typeof args[0]==='function')return origConnect(...args);
   return origConnect(...args).then(client=>{
      const query=client.query.bind(client),release=client.release.bind(client);
      client.query=async(...queryArgs)=>{const r=await query(...queryArgs);if(queryArgs[0]==='COMMIT'&&loseCommit){loseCommit=false;throw Error('synthetic committed but acknowledgement lost');}return r;};
      client.release=(...releaseArgs)=>{client.query=query;client.release=release;return release(...releaseArgs);};
      return client;
   });
 };
 for(const [kind,bytes,mime,extension] of [['photo',photoBytes,'image/jpeg','jpg'],['video',videoBytes,'video/mp4','mp4']]){
   const operation=crypto.randomUUID();
   const submit=(caption='Same intent')=>request(app).post('/r/'+restaurant.id+'/'+kind).field('uploadOperationId',operation).field('caption',caption).attach('file',bytes,{filename:'test.'+extension,contentType:mime});
   const before=written.length;
   loseCommit=true;const lost=await submit();
   assert.equal(lost.status,500,JSON.stringify(lost.body));
   assert.equal(deleted.length,0);
   const [a,b]=await Promise.all([submit(),submit()]);
   assert.equal(a.status,kind==='photo'?201:202,JSON.stringify(a.body));assert.equal(b.status,a.status);
   const id=a.body.media?.id||a.body.id;assert.equal(id,b.body.media?.id||b.body.id);
   assert.equal(written.length-before,kind==='photo'?2:1);
   assert.equal((await submit('Different intent')).status,409);
   const row=await one('SELECT * FROM restaurant_media WHERE id=$1',[id]);assert(objects.has(row.storage_key));
   if(kind==='video')assert.equal((await one('SELECT count(*)::int n FROM restaurant_media_processing_jobs WHERE media_id=$1',[id])).n,2);
   console.log(kind,'lost COMMIT, concurrent exact replay, one media row/storage set, changed intent rejected PASS');
 }
 pool.connect=origConnect;
 const saved=await pool.query('SELECT storage_key,thumbnail_key FROM restaurant_media WHERE restaurant_id=$1',[restaurant.id]);
 assert.equal(saved.rows.length,2);
 const keys=saved.rows.flatMap(r=>[r.storage_key,r.thumbnail_key].filter(Boolean));
 await pool.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour' WHERE storage_key=ANY($1::text[])",[keys]);
 const outcome=await cleanup.processStorageDeletionQueue({limit:500});
 assert(keys.every(k=>objects.has(k)));assert.equal(deleted.filter(k=>keys.includes(k)).length,0);
 assert.equal((await one('SELECT count(*)::int n FROM storage_deletion_queue WHERE storage_key=ANY($1::text[])',[keys])).n,0);
 console.log('fenced worker preserved committed original/thumbnail/video keys',outcome);
 const mine=async()=>request(app).get('/r/'+restaurant.id+'/mine');
 const vid=await one("SELECT id FROM restaurant_media WHERE restaurant_id=$1 AND media_type='video_upload'",[restaurant.id]);
 let item=(await mine()).body.items.find(m=>m.id===vid.id);assert.equal(item.processing_status,'quarantine');assert.equal(item.url,null);
 await pool.query("UPDATE restaurant_media SET processing_status='failed',processing_error='Synthetic failure' WHERE id=$1",[vid.id]);
 item=(await mine()).body.items.find(m=>m.id===vid.id);assert.equal(item.processing_status,'failed');assert.equal(item.url,null);
 await pool.query("UPDATE restaurant_media SET processing_status='ready',csam_status='pass' WHERE id=$1",[vid.id]);
 item=(await mine()).body.items.find(m=>m.id===vid.id);assert.equal(item.processing_status,'ready');assert(item.url);
 await pool.query("UPDATE restaurant_media SET csam_status='flagged',processing_status='quarantine',status='hidden' WHERE id=$1",[vid.id]);
 item=(await mine()).body.items.find(m=>m.id===vid.id);assert.equal(item.csam_status,'flagged');assert.equal(item.url,null);
 console.log('durable own status pending, failed, ready and blocked with unsafe URLs withheld PASS');
}
main().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>pool.end());

'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
process.env.NODE_ENV='test';
const api=require('./conditional-shadow-storage.cjs'),s=api.testOnly;
const family=require('./bytes.cjs').testOnly,{generateExplicitKeyring}=require('../../utils/encryptionKeyring');
const env={OXSTEED_KEK:crypto.randomBytes(32).toString('hex')};env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'condfixture'}));
const prefix='private/encrypted-work-agreement-documents/',key=prefix+'a'.repeat(64)+'.enc',key2=prefix+'b'.repeat(64)+'.enc';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),raw=Buffer.from('%PDF-1.4\nfixture\n%%EOF\n');
const row={id:uuid(1),agreement_id:uuid(2),uploaded_by:uuid(3),helper_id:uuid(4),customer_id:uuid(3),file_url:null,content_type:'application/pdf',file_name:'fixture.pdf',storage_key:'private/work-agreements/documents/'+'d'.repeat(32)+'.pdf'};
const receipt={syntheticOnly:true,documentId:row.id,agreementId:row.agreement_id,uploaderId:row.uploaded_by,sourceKey:row.storage_key,size:raw.length,sha256:family.digest(raw)};
const obj=family.seal(raw,row,receipt,key,env),other=family.seal(raw,row,receipt,key,env),second=family.seal(raw,row,receipt,key2,env);
const deny=p=>a.rejects(p,{code:'work_agreement_conditional_storage_unavailable'});
test('actual local storage conditional race, durable readback, unknown acknowledgement and symlink/path denial',async()=>{
 a(!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|SIGNED_URL_SECRET$|OXSTEED_)/.test(k)));
 a(Object.values(api.gates).every(x=>x===false));for(const op of ['putObjectIfAbsent','verifyExact','readExact','deleteProviderObject'])a.throws(()=>api[op]({approved:true}),{code:'work_agreement_conditional_storage_unavailable'});
 const root=await fs.realpath(await fs.mkdtemp(path.join('/tmp','ox-wa-shadow-local-')));await fs.chmod(root,0o700);
 process.env.LOCAL_UPLOAD_DIR=root;process.env.SIGNED_URL_SECRET='synthetic-conditional-only';
 const storage=require('../../utils/storage');
 const dir=path.join(root,'private','encrypted-work-agreement-documents');
 const read=async k=>{const stream=await storage.getObjectStream(k);a(stream);const v=[];for await(const b of stream)v.push(b);return Buffer.concat(v);};
 try{
  const adapter=await s.createFixture({root,storage});
  // Actual hard-link race with two independently authenticated envelopes
  // for the same target. Exactly one native filesystem publication wins.
  const attempts=await Promise.all([adapter.putObjectIfAbsent(key,obj,{contentType:'application/octet-stream'}),adapter.putObjectIfAbsent(key,other,{contentType:'application/octet-stream'})]);
  a.equal(attempts.filter(x=>x.stored).length,1);a.equal(attempts.filter(x=>!x.stored).length,1);
  const winner=attempts[0].stored?obj:other,loser=attempts[0].stored?other:obj;
  a.deepEqual(await read(key),winner);const proof=await adapter.verifyExact(key,{size:winner.length,sha256:s.hash(winner)});a.equal(proof.exact,true);a.equal(proof.activationReady,false);
  a.deepEqual(family.open(await adapter.readExact(key,{size:winner.length,sha256:s.hash(winner)}),row,receipt,key,{id:uuid(3),is_active:true,deleted_at:null},env),raw);
  await deny(adapter.verifyExact(key,{size:loser.length,sha256:s.hash(loser)}));await deny(adapter.readExact(key,{size:loser.length,sha256:s.hash(loser)}));
  a.deepEqual(await adapter.putObjectIfAbsent(key,winner,{contentType:'application/octet-stream'}),{stored:false});a.deepEqual(await read(key),winner);
  // A valid object is published and fsynced but acknowledgment is lost:
  // no object deletion/overwrite; a separate read confirms exact bytes.
  const lost=await s.createFixture({root,storage,afterDurableLink:()=>{throw Error('synthetic lost ACK');}});
  await deny(lost.putObjectIfAbsent(key2,second,{contentType:'application/octet-stream'}));
  a.deepEqual(await read(key2),second);a.equal((await adapter.verifyExact(key2,{size:second.length,sha256:s.hash(second)})).exact,true);a.deepEqual(await adapter.putObjectIfAbsent(key2,second,{contentType:'application/octet-stream'}),{stored:false});
  for(const alias of [key.replace('private/','private//'),'/'+key,key.replace('private/','tmp/../private/'),key.replace(/\//g,'\\'),key.replace('private/','private/./'),key.replace(prefix,'public-uploads/'),key.replace(prefix,'practice-worlds/'+uuid(3)+'/'+prefix),key.slice(0,-4)+'.pdf'])await deny(adapter.putObjectIfAbsent(alias,obj,{contentType:'application/octet-stream'}));
  await deny(adapter.putObjectIfAbsent(prefix+'c'.repeat(64)+'.enc',Buffer.from('plaintext'),{contentType:'application/octet-stream'}));
  await deny(adapter.putObjectIfAbsent(prefix+'c'.repeat(64)+'.enc',obj,{contentType:'application/pdf'}));
  const ac=new AbortController();ac.abort();await deny(adapter.putObjectIfAbsent(prefix+'c'.repeat(64)+'.enc',obj,{contentType:'application/octet-stream',signal:ac.signal}));
  const victim=path.join(root,'victim');await fs.writeFile(victim,'synthetic target',{mode:0o600});
  const symlink=prefix+'c'.repeat(64)+'.enc';await fs.symlink(victim,path.join(dir,path.basename(symlink)));
  a.deepEqual(await adapter.putObjectIfAbsent(symlink,obj,{contentType:'application/octet-stream'}),{stored:false});await deny(adapter.verifyExact(symlink,{size:obj.length,sha256:s.hash(obj)}));await deny(adapter.readExact(symlink,{size:obj.length,sha256:s.hash(obj)}));a.equal(await fs.readFile(victim,'utf8'),'synthetic target');
  const badDir=prefix+'e'.repeat(64)+'.enc';await fs.mkdir(path.join(dir,path.basename(badDir)),{mode:0o700});
  a.deepEqual(await adapter.putObjectIfAbsent(badDir,obj,{contentType:'application/octet-stream'}),{stored:false});await deny(adapter.verifyExact(badDir,{size:obj.length,sha256:s.hash(obj)}));await deny(adapter.readExact(badDir,{size:obj.length,sha256:s.hash(obj)}));
  // Remote configuration is refused before any call into storage provider.
  process.env.AWS_S3_ENDPOINT='https://fixture.invalid';try{await deny(s.createFixture({root,storage}));await deny(adapter.putObjectIfAbsent(key,obj,{contentType:'application/octet-stream'}));}finally{delete process.env.AWS_S3_ENDPOINT;}
  // No scratch links or metadata sidecars remain, and the actual reserved
  // prefix blocks generic signed downloads after publication.
  a(!(await fs.readdir(dir)).some(n=>n.startsWith('.conditional-')||n.endsWith('.meta.json')));
  await a.rejects(storage.getSignedDownloadUrl(key),/requires authenticated download/);
  const exp=Math.floor(Date.now()/1000)+60,sig=crypto.createHmac('sha256',process.env.SIGNED_URL_SECRET).update(key+':'+exp).digest('hex');a.equal(storage.verifyLocalDownloadSignature(key,exp,sig),false);
  // A directory symlink swap must not be followed, even to another local
  // owner-only synthetic directory. Existing bytes remain untouched.
  const kept=path.join(root,'original-prefix');await fs.rename(dir,kept);await fs.mkdir(path.join(root,'other-dir'),{mode:0o700});await fs.symlink(path.join(root,'other-dir'),dir);
  await deny(adapter.putObjectIfAbsent(prefix+'f'.repeat(64)+'.enc',obj,{contentType:'application/octet-stream'}));await deny(adapter.verifyExact(key,{size:winner.length,sha256:s.hash(winner)}));a.deepEqual(await fs.readFile(path.join(kept,path.basename(key))),winner);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

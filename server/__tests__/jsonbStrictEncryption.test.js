'use strict';
const {assertJsonbWriteAllowed,classifyJsonbValue,classifyJsonbKey}=require('../security/jsonbClassification');
const {MARKER,contextForJsonbPath,encryptStrictJsonbPayload:encrypt,decryptStrictJsonbPayload:decrypt}=require('../security/jsonbStrictEncryption');
const {generateExplicitKeyring,encryptValue,decryptValue}=require('../utils/encryptionKeyring');
const ctx={table:'public.fixture',column:'payload',rowId:'9007199254740993'};
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const bootstrap={ENCRYPTION_KEY:'31'.repeat(32)};
const key=(name)=>['key',name],index=i=>['index',i];
const marker=(value,path,context=ctx,keys=env)=>({[MARKER]:encryptValue(JSON.stringify(value),contextForJsonbPath(context,path),keys)});
test('legacy inventory remains collapsed; strict rejects declaration and every actual array occurrence',()=>{
 const raw={status:[{email:'raw-one'},{email:'raw-two'}]};
 expect([...classifyJsonbValue(raw).keys()]).toContain('status[].email');
 expect(()=>assertJsonbWriteAllowed(raw,{encryptedPaths:['status[].email']})).toThrow(/declarations/);
 const enc=encrypt(raw,ctx,env);
 expect(assertJsonbWriteAllowed(enc,ctx,env)).toBe(true);
 const mixed={status:[enc.status[0],raw.status[1]]};
 expect(()=>assertJsonbWriteAllowed(mixed,ctx,env)).toThrow(/must be encrypted/);
 expect(()=>assertJsonbWriteAllowed({status:[enc.status[1],enc.status[0]]},ctx,env)).toThrow(/authentication/);
 expect(()=>assertJsonbWriteAllowed({status:[enc.status[0],enc.status[0]]},ctx,env)).toThrow(/authentication/);
});
test('typed exact values and nested encrypted occurrences inside sensitive containers; O1 unchanged',()=>{
 const raw={status:'active',amount:0,is_active:false,source:[{status:'kept'}],
   email:null,phone:'',wage:125.25,signature:false,notes:[{name:'Synthetic',status:'ok'},{name:null}],address:{street:'fixture street',country:'US'}};
 const saved=encrypt(raw,ctx,env);
 for(const field of ['email','phone','wage','signature','notes','address'])expect(saved[field][MARKER]).toMatch(/^v2\./);
 expect(saved.status).toBe('active');expect(saved.amount).toBe(0);expect(saved.source).toEqual(raw.source);
 expect(JSON.stringify(saved)).not.toContain('fixture street');
 expect(decrypt(saved,ctx,env)).toEqual(raw);
 const inner=JSON.parse(decryptValue(saved.notes[MARKER],contextForJsonbPath(ctx,[key('notes')]),env));
 expect(inner[0].name[MARKER]).toMatch(/^v2\./);expect(inner[1].name[MARKER]).toMatch(/^v2\./);
 expect(inner[0].status).toBe('ok');
 const forged={notes:marker([{name:'raw nested'}],[key('notes')])};
 expect(()=>assertJsonbWriteAllowed(forged,ctx,env)).toThrow(/must be encrypted/);
});
test('wrong exact row/path/table/column and typed object-key vs array-index alias fail',()=>{
 const value=encrypt({email:'fixture'},ctx,env);
 for(const other of [{...ctx,rowId:'9007199254740994'},{...ctx,column:'other'},{...ctx,table:'public.other'}]){
   expect(()=>assertJsonbWriteAllowed(value,other,env)).toThrow(/authentication/);
 }
 expect(()=>assertJsonbWriteAllowed({phone:value.email},ctx,env)).toThrow(/authentication/);
 expect(contextForJsonbPath(ctx,[key('status'),key('0'),key('email')])).not.toEqual(contextForJsonbPath(ctx,[key('status'),index(0),key('email')]));
 expect(contextForJsonbPath({...ctx,rowId:'a|row=b'},[key('email')])).not.toEqual(contextForJsonbPath({...ctx,rowId:'b'},[key('email')]));
 expect(()=>assertJsonbWriteAllowed({email:value.email},{...ctx,rowId:9007199254740993},env)).toThrow(/row binding/);
 for(const bad of ['status.email','status[0]','status[]',''])expect(()=>encrypt({[bad]:'fixture'},ctx,env)).toThrow(/ambiguous/);
 expect(()=>contextForJsonbPath(ctx,[key('status.email')])).toThrow(/ambiguous/);
 expect(()=>contextForJsonbPath(ctx,[key('status'),['index','0'],key('email')])).toThrow(/typed/);
});
test('raw S1 inside nested arrays and inside authenticated encrypted containers is still rejected',()=>{
 expect(()=>encrypt({status:[[{api_key:'fixture-secret'}]]},ctx,env)).toThrow(/S1 secret/);
 expect(()=>encrypt({notes:[[{password:'fixture-secret'}]]},ctx,env)).toThrow(/S1 secret/);
 const forged={notes:marker([{status:[{api_key:'fixture-secret'}]}],[key('notes')])};
 expect(()=>assertJsonbWriteAllowed(forged,ctx,env)).toThrow(/S1 secret/);
 const hiddenUnknown={notes:marker([{mystery:'raw'}],[key('notes')])};
 expect(()=>assertJsonbWriteAllowed(hiddenUnknown,ctx,env)).toThrow(/unclassified/);
 for(const name of ['token_hash','card_last4','secret_digest']){
   expect(classifyJsonbKey(name).protection).toBe('hashed');
   expect(()=>assertJsonbWriteAllowed({[name]:'abc'},ctx,env)).toThrow(/lacks reviewed proof/);
 }
});
test('strict rejects legacy or malformed marks, bootstrap active/retired, noncanonical envelopes and missing explicit context',()=>{
 const stored=encrypt({email:'fixture'},ctx,env);
 for(const v of ['v2.ciphertext',{$enc:'v2.fake'},{$encJson:'v2.fake'},{[MARKER]:'v2.fake'},{...stored.email,status:'fake'}]){
   expect(()=>assertJsonbWriteAllowed({email:v},ctx,env)).toThrow();
 }
 const parts=stored.email[MARKER].split('.');parts[4]=Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url');
 expect(()=>assertJsonbWriteAllowed({email:{[MARKER]:parts.join('.')}},ctx,env)).toThrow(/authenticated v2/);
 expect(()=>encrypt({email:'fixture'},ctx,bootstrap)).toThrow(/explicit wrapped/);
 const bootstrapStored={email:marker('fixture',[key('email')],ctx,bootstrap)};
 expect(()=>assertJsonbWriteAllowed(bootstrapStored,ctx,bootstrap)).toThrow();
 const mixedEnv={OXSTEED_KEK:'31'.repeat(32)};
 mixedEnv.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:mixedEnv.OXSTEED_KEK,oldEncryptionKeyHex:bootstrap.ENCRYPTION_KEY,version:'other'}));
 expect(()=>assertJsonbWriteAllowed(bootstrapStored,ctx,mixedEnv)).toThrow();
 expect(()=>assertJsonbWriteAllowed(stored,{},env)).toThrow(/row binding/);
 expect(()=>encrypt({email:stored.email},ctx,env)).toThrow(/reserved/);
 expect(()=>assertJsonbWriteAllowed({status:stored.email},ctx,env)).toThrow(/reserved/);
});
test('non-sensitive JSON unchanged without key or declaration; rejects non-JSON aliases and inaccessible values without content leaks',()=>{
 const operational={status:[{state:'ok',count:2}],is_active:false,amount:0};
 expect(assertJsonbWriteAllowed(operational,{},{})).toBe(true);
 expect(encrypt(operational,ctx,{})).toEqual(operational);
 const cycle={status:{}};cycle.status.status=cycle;
 for(const bad of [{status:undefined},{status:NaN},{status:-0},{status:Infinity},{status:9007199254740992},{status:new Date()},
   {status:Array(2)},cycle,JSON.parse('{"__proto__":{"status":"ok"}}')]){
   expect(()=>assertJsonbWriteAllowed(bad,ctx,env)).toThrow();
 }
 const accessor={};Object.defineProperty(accessor,'status',{enumerable:true,get(){throw Error('fixture-secret-body');}});
 expect(()=>assertJsonbWriteAllowed(accessor,ctx,env)).toThrow(/non-JSON object member/);
 try{assertJsonbWriteAllowed({'fixture-secret-key':'fixture-secret-body'},ctx,env);throw Error('expected failure');}catch(e){
   expect(e.code).toBe('JSONB_CLASSIFICATION_GATE');expect(e.message).not.toContain('fixture-secret');
 }
});
test('explicit retired nonbootstrap ciphertext remains authenticated under wrapped keyring; new encryption uses active key',()=>{
 const old=encrypt({email:'fixture'},ctx,env);
 const newRing={OXSTEED_KEK:env.OXSTEED_KEK};
 const active=generateExplicitKeyring({newKekHex:newRing.OXSTEED_KEK,version:'next'});
 const retired=JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}));
 newRing.OXSTEED_DEK_KEYRING=JSON.stringify([...active,...retired]);
 expect(assertJsonbWriteAllowed(old,ctx,newRing)).toBe(true);
 expect(decrypt(old,ctx,newRing)).toEqual({email:'fixture'});
 expect(encrypt({email:'fixture'},ctx,newRing).email[MARKER]).toMatch(/^v2\.jsonb-next\./);
});
test('context accessors and proxy errors cannot leak content or change binding',()=>{
 const bad={table:ctx.table,column:ctx.column};Object.defineProperty(bad,'rowId',{enumerable:true,get(){throw Error('fixture-secret');}});
 expect(()=>encrypt({email:'fixture'},bad,env)).toThrow(/row binding required/);
 const proxy=new Proxy({}, {ownKeys(){throw Error('fixture-secret');}});
 try{assertJsonbWriteAllowed(proxy,ctx,env);throw Error('expected failure');}catch(e){
   expect(e.code).toBe('JSONB_CLASSIFICATION_GATE');expect(e.message).not.toContain('fixture-secret');
 }
});
test('transparent and mutable proxies reject before any traps at every strict boundary',()=>{
 const trap=jest.fn(()=>{throw Error('fixture-secret-trap');});
 const handler={get:trap,getPrototypeOf:trap,ownKeys:trap,getOwnPropertyDescriptor:trap,has:trap};
 const object=new Proxy({status:'safe'},handler);
 const array=new Proxy([{status:'safe'}],handler);
 const options=new Proxy(ctx,handler);
 const markerProxy=new Proxy(encrypt({email:'fixture'},ctx,env).email,handler);
 const segments=new Proxy([key('email')],handler);
 const segment=new Proxy(key('email'),handler);
 const revoked=Proxy.revocable({status:'safe'},{});revoked.revoke();
 for(const attempt of [
   ()=>assertJsonbWriteAllowed(object,ctx,env),
   ()=>assertJsonbWriteAllowed({status:object},ctx,env),
   ()=>assertJsonbWriteAllowed(array,ctx,env),
   ()=>assertJsonbWriteAllowed({status:array},ctx,env),
   ()=>assertJsonbWriteAllowed({email:markerProxy},ctx,env),
   ()=>assertJsonbWriteAllowed({status:'safe'},options,env),
   ()=>encrypt({status:'safe'},options,env),
   ()=>decrypt({status:'safe'},options,env),
   ()=>contextForJsonbPath(options,[key('email')]),
   ()=>contextForJsonbPath(ctx,segments),
   ()=>contextForJsonbPath(ctx,[segment]),
   ()=>encrypt({email:'fixture'},ctx,new Proxy(env,handler)),
   ()=>assertJsonbWriteAllowed(revoked.proxy,ctx,env),
 ]){
   expect(attempt).toThrow(/proxy values are not permitted/);
 }
 expect(trap).not.toHaveBeenCalled();
 // A transparent proxy passes all previous shape checks and can
 // switch its serialized view after validation; even without traps reject.
 expect(()=>assertJsonbWriteAllowed(new Proxy({status:'safe'},{}),ctx,env)).toThrow(/proxy/);
 let expose=false;const mutable=new Proxy({status:'safe'},{get(target,k){return k==='toJSON'&&expose?()=>({email:'raw'}):Reflect.get(target,k);}});
 expect(()=>assertJsonbWriteAllowed(mutable,ctx,env)).toThrow(/proxy/);expose=true;
 expect(JSON.stringify(mutable)).toContain('raw');
 const plain={status:[{state:'ready'}],email:'fixture'};
 expect(decrypt(encrypt(plain,ctx,env),ctx,env)).toEqual(plain);
});
test('reject inherited array serializers that would differ from validated own entries',()=>{
 class MutableArray extends Array{toJSON(){return [{email:'raw'}];}}
 const arr=new MutableArray({status:'safe'});
 expect(()=>assertJsonbWriteAllowed(arr,ctx,env)).toThrow(/array prototype/);
 expect(()=>contextForJsonbPath(ctx,new MutableArray(key('email')))).toThrow(/typed JSONB path/);
 expect(assertJsonbWriteAllowed([{status:'safe'}],ctx,env)).toBe(true);
});

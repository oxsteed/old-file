'use strict';
let mockEnabled=false,mockKeyEnv;
const mockRedis={get:jest.fn(),setex:jest.fn(),mget:jest.fn(),pipeline:jest.fn(),del:jest.fn()};
jest.mock('../utils/redis',()=>mockRedis);
jest.mock('../security/redisTranslationCacheEncryption',()=>{
 const actual=jest.requireActual('../security/redisTranslationCacheEncryption');
 return {...actual,get STAGE_REDIS_TRANSLATION_CACHE(){return mockEnabled;},get READ_REDIS_TRANSLATION_CACHE(){return mockEnabled;},
  encode:(key,kind,value)=>actual.encode(key,kind,value,mockEnabled,mockKeyEnv),
  decode:(key,kind,value)=>actual.decode(key,kind,value,mockEnabled,mockKeyEnv)};
});
jest.mock('../utils/translateService',()=>({translateTexts:jest.fn(),detectLanguage:jest.fn()}));
jest.mock('../modules/localization/localeService',()=>({listLanguages:jest.fn(),normalizeLanguageCode:(x,d='en')=>x||d,isSupportedLanguage:jest.fn(async()=>true)}));
jest.mock('../modules/glossary/glossaryService',()=>({
 getGlossaryContext:jest.fn(),protectGlossaryTerms:t=>({maskedText:t,replacements:[],glossaryHits:[]}),
 restoreGlossaryTerms:t=>t,validateGlossaryOutput:()=>[]}));
jest.mock('../modules/providers/providerRegistry',()=>({translateWithFallback:jest.fn(),detectWithFallback:jest.fn(),getModelPolicyVersion:()=> 'fixture-v1'}));
jest.mock('../modules/translation/translationRepository',()=>({
 createTranslationRequest:jest.fn(),completeTranslationRequest:jest.fn(),failTranslationRequest:jest.fn(),
 findApprovedTranslationByCacheKey:jest.fn(),saveTranslation:jest.fn()}));
const hash=require('crypto'),ring=require('../utils/encryptionKeyring');
const actual=jest.requireActual('../security/redisTranslationCacheEncryption');
const platform=require('../modules/cache/translationCacheService'),legacy=require('../utils/translationCache');
const service=require('../modules/translation/translationService'),repo=require('../modules/translation/translationRepository');
const providers=require('../modules/providers/providerRegistry'),fallback=require('../utils/translateService');
const kek='8'.repeat(64);
const old=ring.generateExplicitKeyring({newKekHex:kek,version:'rediscacheold'});
const next=ring.generateExplicitKeyring({newKekHex:kek,version:'rediscachenew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...next])};
const TTL=2592000,DETECT_TTL=604800;
const input={text:'Synthetic fixture',sourceLang:'en',targetLang:'ar'};
const key=platform.buildTranslationCacheKey({normalizedText:input.text,sourceLanguage:'en',targetLanguage:'ar',tone:'default',glossaryId:null,glossaryVersion:0,modelPolicyVersion:'fixture-v1'});
const legacyKey=text=>'translation:en:ar:'+hash.createHash('md5').update(text).digest('hex');
const value={translatedText:'العربية',provider:'fixture-provider',model:'fixture-model',confidence:0.9,warnings:['fixture warning'],glossaryHits:[],translationId:'fixture-id',providerAttempts:[{ok:true,providerId:'fixture-provider'}]};
let stored,queued;
beforeEach(()=>{
 jest.resetAllMocks();mockEnabled=false;mockKeyEnv=env;stored=new Map();queued=[];
 require('../modules/localization/localeService').isSupportedLanguage.mockResolvedValue(true);
 mockRedis.get.mockImplementation(async k=>stored.get(k)??null);
 mockRedis.setex.mockImplementation(async(k,ttl,v)=>{stored.set(k,v);return 'OK';});
 mockRedis.mget.mockImplementation(async(...keys)=>keys.map(k=>stored.get(k)??null));
 mockRedis.pipeline.mockImplementation(()=>({setex:(k,ttl,v)=>{queued.push([k,ttl,v]);return this;},exec:async()=>{for(const [k,,v]of queued)stored.set(k,v);return [];}}));
 mockRedis.del.mockImplementation(async k=>Number(stored.delete(k)));
 fallback.translateTexts.mockImplementation(async texts=>texts.map(t=>'translated '+t));
 fallback.detectLanguage.mockResolvedValue('AR-LANG');
 repo.createTranslationRequest.mockResolvedValue('fixture-request');repo.completeTranslationRequest.mockResolvedValue();
 repo.findApprovedTranslationByCacheKey.mockResolvedValue(null);repo.saveTranslation.mockResolvedValue({id:'fixture-id'});
 providers.translateWithFallback.mockResolvedValue({translatedText:'provider fixture Arabic',provider:'fixture',model:'fixture-v1',confidence:.9,warnings:['review fixture']});
});
test('literal source gates OFF and exact existing plaintext formats/keys/TTLs/detection unaffected',async()=>{
 expect(actual.STAGE_REDIS_TRANSLATION_CACHE).toBe(false);expect(actual.READ_REDIS_TRANSLATION_CACHE).toBe(false);expect(actual.REDIS_TRANSLATION_CACHE_CUTOVER_APPROVED).toBe(false);
 await platform.setCachedTranslation(key,value);
 expect(mockRedis.setex).toHaveBeenCalledWith(key,TTL,JSON.stringify(value));expect(await platform.getCachedTranslation(key)).toEqual(value);
 expect(await legacy.getTranslation('legacy one','en','ar')).toBe('translated legacy one');
 expect(mockRedis.setex).toHaveBeenCalledWith(legacyKey('legacy one'),TTL,'translated legacy one');
 expect(await legacy.getTranslation('legacy one','en','ar')).toBe('translated legacy one');expect(fallback.translateTexts).toHaveBeenCalledTimes(1);
 expect(await legacy.getTranslations(['legacy one','legacy two'],'en','ar')).toEqual(['translated legacy one','translated legacy two']);
 expect(queued).toEqual([[legacyKey('legacy two'),TTL,'translated legacy two']]);
 const detectKey='translation-platform:v2:detect:'+hash.createHash('sha256').update('fixture').digest('hex');
 await platform.setCachedDetectedLanguage('fixture','ar');expect(mockRedis.setex).toHaveBeenCalledWith(detectKey,DETECT_TTL,'ar');
 expect(await platform.getCachedDetectedLanguage('fixture')).toBe('ar');
 expect(await legacy.getCachedDetectedLanguage(' legacy fixture ')).toBe('ar');
 expect(mockRedis.setex).toHaveBeenCalledWith('lt_detect:'+hash.createHash('md5').update('legacy fixture').digest('hex'),DETECT_TTL,'ar');
});
test('strict authenticated payload, full key/kind binding, tamper/legacy miss, retired-key readability, bounds and unavailable writes',async()=>{
 mockEnabled=true;
 await platform.setCachedTranslation(key,value);const sealed=stored.get(key);
 expect(sealed).toMatch(/^v2\.messaging-rediscacheold\./);expect(sealed).not.toContain(value.translatedText);
 expect(mockRedis.setex).toHaveBeenCalledWith(key,TTL,sealed);expect(await platform.getCachedTranslation(key)).toEqual(value);
 const other=key.slice(0,-1)+(key.endsWith('a')?'b':'a');stored.set(other,sealed);
 expect(await platform.getCachedTranslation(other)).toBeNull();
 stored.set(key,JSON.stringify(value));expect(await platform.getCachedTranslation(key)).toBeNull();
 const p=sealed.split('.'),tag=Buffer.from(p[4],'base64url');tag[0]^=1;
 stored.set(key,[...p.slice(0,4),tag.toString('base64url')].join('.'));expect(await platform.getCachedTranslation(key)).toBeNull();
 stored.set(key,sealed);mockKeyEnv=rotated;expect(await platform.getCachedTranslation(key)).toEqual(value);
 mockKeyEnv={...env,OXSTEED_KEK:'9'.repeat(64)};expect(await platform.getCachedTranslation(key)).toBeNull();
 const writes=mockRedis.setex.mock.calls.length;await platform.setCachedTranslation(key,value);expect(mockRedis.setex).toHaveBeenCalledTimes(writes);
 mockKeyEnv=env;
 await platform.setCachedTranslation(key,{translatedText:'x'.repeat(actual.LIMITS.platform)});
 await platform.setCachedTranslation(key,{invalid:true});
 expect(mockRedis.setex).toHaveBeenCalledTimes(writes);
 expect(actual.encode(key,'legacy','fixture',true,env)).toBeNull();
 expect(actual.decode(legacyKey('fixture'),'legacy',sealed,true,env)).toBeNull();
 expect(actual.encode(legacyKey('fixture'),'legacy','\ud800',true,env)).toBeNull();
 const empty=actual.seal(legacyKey('empty'),'legacy','',env);expect(actual.open(legacyKey('empty'),'legacy',empty,env)).toBe('');
});
test('active translation service follows unchanged cache-hit, approved SQL miss, provider miss and review behavior with mocks only',async()=>{
 mockEnabled=true;
 // A plaintext retained cache row cannot be returned in strict mode.
 stored.set(key,JSON.stringify({...value,translatedText:'old plaintext fixture'}));
 repo.findApprovedTranslationByCacheKey.mockResolvedValueOnce({translatedText:'approved fixture',provider:'db-fixture',model:'m',qualityScore:'0.9',metadata:{warnings:[]},id:'approved-id'});
 const sql=await service.translateText(input,{requesterUserId:'fixture-owner'});
 expect(sql).toMatchObject({translatedText:'approved fixture',cached:true,translationId:'approved-id'});
 expect(repo.findApprovedTranslationByCacheKey).toHaveBeenCalledWith(key);expect(providers.translateWithFallback).not.toHaveBeenCalled();
 expect(stored.get(key)).toMatch(/^v2\./);
 const replay=await service.translateText(input,{requesterUserId:'other-fixture-owner'});
 expect(replay.translatedText).toBe('approved fixture');expect(repo.findApprovedTranslationByCacheKey).toHaveBeenCalledTimes(1);
 expect(repo.createTranslationRequest.mock.calls.map(([x])=>x.requesterUserId)).toEqual(['fixture-owner','other-fixture-owner']);
 stored.set(key,'malformed');
 const translated=await service.translateText(input,{requesterUserId:null});
 expect(translated).toMatchObject({translatedText:'provider fixture Arabic',cached:false});
 expect(providers.translateWithFallback).toHaveBeenCalledTimes(1);
 expect(repo.saveTranslation).toHaveBeenCalledWith(expect.objectContaining({reviewStatus:'needs_review',cacheKey:key}));
 expect(await platform.getCachedTranslation(key)).toMatchObject({translatedText:'provider fixture Arabic'});
 // Redis unavailable remains a miss; write failure cannot suppress result.
 mockRedis.get.mockRejectedValueOnce(Error('fixture unavailable'));mockRedis.setex.mockRejectedValueOnce(Error('fixture unavailable'));
 const unavailable=await service.translateText(input);
 expect(unavailable.translatedText).toBe('provider fixture Arabic');expect(providers.translateWithFallback).toHaveBeenCalledTimes(2);
});
test('legacy strict mget per-item misses preserve order, duplicate keys, empty-as-miss, same SETEX, invalidation and write failure fallback',async()=>{
 mockEnabled=true;
 const texts=['hit','plain','empty','wrong','hit','unwritten'];
 const hit=actual.seal(legacyKey('hit'),'legacy','cached hit',env);
 stored.set(legacyKey('hit'),hit);stored.set(legacyKey('plain'),'plaintext fixture');
 stored.set(legacyKey('empty'),actual.seal(legacyKey('empty'),'legacy','',env));stored.set(legacyKey('wrong'),hit);
 fallback.translateTexts.mockResolvedValueOnce(['fresh plain','fresh empty','fresh wrong','x'.repeat(actual.LIMITS.legacy+1)]);
 const result=await legacy.getTranslations(texts,'en','ar');
 expect(mockRedis.mget).toHaveBeenCalledWith(...texts.map(legacyKey));
 expect(fallback.translateTexts).toHaveBeenCalledWith(['plain','empty','wrong','unwritten'],'ar','en');
 expect(result).toEqual(['cached hit','fresh plain','fresh empty','fresh wrong','cached hit','x'.repeat(actual.LIMITS.legacy+1)]);
 expect(queued.map(([k,ttl])=>[k,ttl])).toEqual(['plain','empty','wrong'].map(t=>[legacyKey(t),TTL]));
 expect(actual.open(legacyKey('plain'),'legacy',stored.get(legacyKey('plain')),env)).toBe('fresh plain');
 expect(stored.has(legacyKey('unwritten'))).toBe(false);
 expect(await legacy.getTranslation('hit','en','ar')).toBe('cached hit');
 await legacy.invalidateTranslation('hit','en','ar');expect(mockRedis.del).toHaveBeenCalledWith(legacyKey('hit'));
 expect(stored.has(legacyKey('hit'))).toBe(false);
 mockRedis.pipeline.mockImplementationOnce(()=>{throw Error('fixture pipeline down');});
 expect(await legacy.getTranslations(['another'],'en','ar')).toEqual(['translated another']);
 mockRedis.get.mockRejectedValueOnce(Error('fixture unavailable'));mockRedis.setex.mockRejectedValueOnce(Error('fixture unavailable'));
 expect(await legacy.getTranslation('single miss','en','ar')).toBe('translated single miss');
 expect(await legacy.getTranslation('unchanged','en','en')).toBe('unchanged');
 mockRedis.mget.mockRejectedValueOnce(Error('fixture mget failure'));
 expect(await legacy.getTranslations(['fresh a','fresh b'],'en','ar')).toEqual(['translated fresh a','translated fresh b']);
 const detectKey='translation-platform:v2:detect:'+hash.createHash('sha256').update('fixture').digest('hex');
 await platform.setCachedDetectedLanguage('fixture','ar');expect(mockRedis.setex).toHaveBeenCalledWith(detectKey,DETECT_TTL,'ar');
});

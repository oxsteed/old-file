'use strict';
const fs=require('node:fs'),path=require('node:path');
const {contactWrite,createUserContactWriteMode,derivedContactMetadata,requireExplicitContactWriterKeys}=require('../security/userContactWriteMode');
const {canonicalContactReappearance}=require('./fixtures/contactLeg3/registryRatchet');
const {userContactColumns}=require('../security/contactFields');
const root=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const writerPaths=[
 'controllers/adminSelfSettingsController.js','controllers/agentOnboardingController.js','controllers/authController.js',
 'controllers/helperRegistrationController.js','controllers/mobileController.js','controllers/superAdminController.js',
 'controllers/superAdminUserController.js','jobs/scheduledDeletionJob.js','models/userModel.js','routes/privacy.js',
 'security/userContactRestoration.js','services/adminAccountRequestService.js','services/adminPhoneVerificationService.js',
 'services/creditStationsService.js','services/investorInvitationService.js','services/lender/inviteService.js',
 'services/privacyRetentionService.js','services/smsNotificationService.js',
];
test('source-only OFF writer gate ignores env and cannot stage encrypted writers with legacy reads',()=>{
 const prior=process.env.USER_CONTACT_ENCRYPTED_WRITES;
 try{
   process.env.USER_CONTACT_ENCRYPTED_WRITES='true';
   expect(require('../security/userContactWriteActivation').encryptedWrites).toBe(false);
   expect(contactWrite.encrypted).toBe(false);
   expect(()=>createUserContactWriteMode({encrypted:true,strictReads:false})).toThrow();
 }finally{if(prior===undefined)delete process.env.USER_CONTACT_ENCRYPTED_WRITES;else process.env.USER_CONTACT_ENCRYPTED_WRITES=prior;}
});
test('same canonical normalized value drives operational metadata without storing plaintext in strict parameter',()=>{
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const c=userContactColumns(id,{email:' A@OxSteed.Internal ',phone:' +1 (123) 456-7890 '},{ENCRYPTION_KEY:'34'.repeat(32)});
 const strict=createUserContactWriteMode({encrypted:true,strictReads:true});
 expect(contactWrite.value(c,'email')).toBe('a@oxsteed.internal');
 expect(strict.field('email')).toBe('is_internal_contact_domain');
 expect(strict.field('phone')).toBe('contact_phone_us_shape');
 expect(strict.value(c,'email')).toBe(true);expect(strict.value(c,'phone')).toBe(true);
 expect(strict.optionalPhone({phone:'1234'})).toBe(false);
 expect(strict.optionalPhone(null)).toBeNull();
 expect(strict.value({phone:null},'phone')).toBe(false);
 expect(derivedContactMetadata('email',null)).toBeNull();
 expect(derivedContactMetadata('phone','1234567890')).toBe(false);
 expect(derivedContactMetadata('phone','abc+1 123-456-7890')).toBe(true); // exact old SQL regexp, no new country policy.
 expect(()=>strict.value(c,'unknown')).toThrow();
});
test('all pinned writer paths have staged strict branch; ten actual insert alternatives replace only canonical columns and provide metadata',()=>{
 let inserts=0;
 for(const rel of writerPaths){
   const src=read(rel);
   expect(src).toContain('userContactWriteMode');
   if(rel==='security/userContactRestoration.js'){
     expect(src).toContain('if (contactWrite.encrypted || !retainedAdmin)');
     continue;
   }
   expect(src).toMatch(/contactWrite\.(?:choose|field)/);
   for(const match of src.matchAll(/contactWrite\.choose\(`(\s*INSERT INTO users[\s\S]*?)`,\s*`(\s*INSERT INTO users[\s\S]*?)`\)/g)){
     inserts++;
     const [legacy,strict]=[match[1],match[2]];
     const cols=q=>q.slice(q.indexOf('(')+1,q.indexOf(')')).split(',').map(x=>x.trim());
     const lc=cols(legacy),sc=cols(strict);
     expect(lc).toContain('email');
     expect(sc).toContain('is_internal_contact_domain');expect(sc).toContain('contact_phone_us_shape');
     expect(sc).not.toContain('email');expect(sc).not.toContain('phone');
     expect(sc).toContain('email_encrypted');expect(sc).toContain('email_blind_index');
     expect(sc.filter(c=>!['is_internal_contact_domain','contact_phone_us_shape'].includes(c)))
       .toEqual(lc.filter(c=>!['email','phone'].includes(c)));
     if(lc.includes('phone')){expect(sc).toContain('phone_encrypted');expect(sc).toContain('phone_blind_index');}
     // Binding order unchanged; optional absent phone marker literal false.
     expect([...strict.matchAll(/\$\d+/g)].map(x=>x[0])).toEqual([...legacy.matchAll(/\$\d+/g)].map(x=>x[0]));
   }
 }
 expect(inserts).toBe(10);
 expect(read('services/encryptionRotationSweeper.js')).toContain('retiredLegacyProof');
 expect(read('services/userContactReadiness.js')).toContain('contact_readiness_legacy_proof_retired');
});
test('inert registry ratchet detects current legacy columns, checks future exact required fields, rejects reappearance',()=>{
 const actual=require('../security/dataClassificationRegistry.json');
 expect(canonicalContactReappearance(actual)).toContain('public.users.email plaintext column present');
 expect(canonicalContactReappearance(actual)).toContain('public.users.phone plaintext column present');
 const simulated=JSON.parse(JSON.stringify(actual));
 delete simulated.tables['public.users'].email;delete simulated.tables['public.users'].phone;
 simulated.debtBaseline=simulated.debtBaseline.filter(k=>!['public.users.email','public.users.phone'].includes(k));
 simulated.tables['public.users'].contact_phone_us_shape=['O1','plaintext-justified','synthetic proposed marker'];
 expect(canonicalContactReappearance(simulated)).toEqual([]);
 // Keep intentional verified alias debt visible; no claim of alias encryption.
 expect(simulated.tables['public.users'].phone_number).toBeDefined();
 simulated.tables['public.users'].email=['S2','plaintext-debt','synthetic reappearance'];
 expect(canonicalContactReappearance(simulated)).toContain('public.users.email plaintext column present');
});

test('owner proof design includes recoverable admin-deleted rows, rejects corrupt/missing metadata and unreviewed retained deletion, never claims production readiness',()=>{
 const {census}=require('./fixtures/contactLeg3/coverageCensus');
 const crypto=require('node:crypto');
 const env={ENCRYPTION_KEY:'34'.repeat(32)};
 const contact=userContactColumns('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',{email:'fixture@example.invalid',phone:null},env);
 const active={...contact,deleted_at:null,is_internal_contact_domain:false,contact_phone_us_shape:false};
 const retained={...active,deleted_at:'2026-12-25',deletion_type:'admin',deletion_finalized_at:null,
   deletion_scheduled_at:'2027-01-01',original_email_hash:crypto.createHash('sha256').update(contact.email).digest('hex')};
 const erased={email:'erased+old@invalid.oxsteed.com',phone:null,deleted_at:'2026-12-25',deletion_type:'self',
   email_encrypted:null,email_blind_index:null,phone_encrypted:null,phone_blind_index:null};
 const now=Date.parse('2026-12-27');
 const report=census([active,retained,erased],env,now);
 expect(report).toMatchObject({active:1,recoverableAdminDeletion:1,erased:1,integrityFailures:0,syntheticSnapshotCongruent:true,productionReady:false});
 expect(JSON.stringify(report)).not.toContain(contact.email);
 expect(census([{...retained,email_encrypted:null,email_blind_index:null}],env,now).integrityFailures).toBe(1);
 expect(census([{...active,contact_phone_us_shape:null}],env,now).integrityFailures).toBe(1);
 expect(census([{...retained,deletion_scheduled_at:'2026-12-26'}],env,now).unresolvedDeletion).toBe(1);
});

test('future strict writer posture refuses bootstrap/derived key and reports only explicit synthetic key mode',()=>{
 const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
 const env={OXSTEED_KEK:'34'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'45'.repeat(32)};
 expect(()=>requireExplicitContactWriterKeys(env)).toThrow();
 const explicit={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'leg3fixture'}))};
 expect(()=>requireExplicitContactWriterKeys({...explicit,OXSTEED_BLIND_INDEX_KEY:undefined})).toThrow();
 expect(requireExplicitContactWriterKeys(explicit)).toEqual({mode:'explicit-wrapped',kekSource:'OXSTEED_KEK',contactKeyId:'contact-leg3fixture',blindIndexKeySource:'dedicated'});
});

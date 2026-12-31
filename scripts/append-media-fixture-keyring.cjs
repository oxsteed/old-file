'use strict';
// Disposable harness only. Append a new dedicated wrapped fixture keyring
// while preserving the existing fixture bootstrap generation. Never read
// process credentials or print keys on stdout/stderr.
const fs=require('node:fs'),crypto=require('node:crypto');
const {generateExplicitKeyring,keyringStatus}=require('../server/utils/encryptionKeyring');
function fail(){throw new Error('Disposable Media keyring fixture unavailable');}
function main(){
 if(process.argv.length!==3)fail();
 const path=process.argv[2],stat=fs.lstatSync(path);
 if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)fail();
 const original=fs.readFileSync(path,'utf8');
 const match=(re)=>Array.from(original.matchAll(re));
 const project=match(/^CREDIT_TEST_PROJECT=(oxsteed-credit-test-[a-z0-9_-]+)$/gm);
 const legacy=match(/^CREDIT_TEST_ENCRYPTION_KEY=([0-9a-f]{64})$/gm);
 if(project.length!==1||legacy.length!==1)fail();
 const existingKek=match(/^MEDIA_TEST_KEK=([0-9a-f]{64})$/gm);
 const existingRing=match(/^MEDIA_TEST_DEK_KEYRING='([^'\r\n]+)'$/gm);
 if(existingKek.length||existingRing.length){
  if(existingKek.length!==1||existingRing.length!==1||existingKek[0][1]===legacy[0][1])fail();
  const status=keyringStatus({ENCRYPTION_KEY:legacy[0][1],OXSTEED_KEK:existingKek[0][1],OXSTEED_DEK_KEYRING:existingRing[0][1]});
  if(status.mode!=='explicit-wrapped'||!status.activeKeyIds?.jsonb||status.activeKeyIds.jsonb.includes('bootstrap'))fail();
  return;
 }
 if(/^MEDIA_TEST_(KEK|DEK_KEYRING)=/m.test(original))fail();
 const kek=crypto.randomBytes(32).toString('hex');
 const ring=JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy[0][1],version:'mediafixture'}));
 fs.appendFileSync(path,`\nMEDIA_TEST_KEK=${kek}\nMEDIA_TEST_DEK_KEYRING='${ring}'\n`,{mode:0o600});
}
try{main();}catch{console.error('Disposable Media keyring fixture unavailable');process.exitCode=1;}

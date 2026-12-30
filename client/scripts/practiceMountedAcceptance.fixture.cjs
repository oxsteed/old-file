'use strict';
// Real mounted pages and API, not browser API stubs. Opt-in only; run under the
// Linux no-egress wrapper with a fresh native PG16 practice schema, local TLS,
// Redis, ClamAV and dedicated local synthetic S3 bucket. No real users.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { execFileSync, spawnSync } = require('node:child_process');
const { describeMountedFailure } = require('./practiceMountedFailureDiagnostic.cjs');
const { acknowledgeFixturePersonaTerms } = require('./practiceMountedConsent.fixture.cjs');
const ROOT = path.resolve(__dirname, '../..');
const ORIGIN = 'https://practice-app.test:8443';
const HANDOFF = 'https://practice-handoff.test:9443';
const { verifyHandoffSignature } = require('../../server/services/practiceHandoffService');
const { PRACTICE_PERSONAS, normalizeWorldId } = require('../../server/practice/worldScope');

function preflight() {
  assert.ok(process.argv.includes('--run-disposable-mounted'), 'Explicit disposable mounted opt-in required');
  assert.equal(process.env.PRACTICE_NATIVE_DISPOSABLE, 'true');
  assert.ok(process.env.PRACTICE_NO_EGRESS_NET &&
    fs.readlinkSync('/proc/self/ns/net') === process.env.PRACTICE_NO_EGRESS_NET, 'Run only under Linux no-egress wrapper');
  assert.ok(/^fixture-[0-9a-f]{32}$/.test(process.env.PRACTICE_NATIVE_MARKER));
  assert.equal(process.env.OXSTEED_APP_MODE, 'practice');
  assert.equal(process.env.PRACTICE_APP_URL, ORIGIN);
  assert.equal(process.env.PRACTICE_PRODUCTION_API_URL, HANDOFF);
  assert.ok(/^fixture-[0-9a-f]{64}$/.test(process.env.PRACTICE_HANDOFF_SECRET), 'Synthetic fixture secret only');
  const root = fs.realpathSync(process.env.PRACTICE_DISPOSABLE_ROOT);
  const fixturePath = name => {
    const file = fs.realpathSync(path.join(root,name));
    assert.equal(path.dirname(file),root); return file;
  };
  return { cert: fs.readFileSync(fixturePath('handoff-cert.pem')),
    key: fs.readFileSync(fixturePath('handoff-key.pem')) };
}
function createBackchannel(tls) {
  const flows = new Map();
  const issue = label => {
    const code = crypto.randomBytes(32).toString('base64url');
    flows.set(code, { expires:Date.now()+60000, profile: { linkId:crypto.randomUUID(),
      displayName:`Synthetic World ${label}`,language:'en',country:'US' } });
    return code;
  };
  const server = https.createServer(tls, (req,res) => {
    const reply = (status,value) => { res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
      res.end(JSON.stringify(value)); };
    if(req.method!=='POST'||req.url!=='/api/practice/handoff/redeem') return reply(404,{});
    let text='';
    req.on('data', data => { text+=data; if(text.length>1024)req.destroy(); });
    req.on('end', () => {
      let code; try { code=JSON.parse(text).code; } catch { return reply(400,{}); }
      if(!verifyHandoffSignature({secret:process.env.PRACTICE_HANDOFF_SECRET,code,
        host:req.headers['x-oxsteed-practice-host'],expectedHost:new URL(ORIGIN).host,
        timestamp:req.headers['x-oxsteed-practice-timestamp'],signature:req.headers['x-oxsteed-practice-signature']})) return reply(401,{});
      const item=flows.get(code); if(!item||item.expires<Date.now())return reply(410,{});
      flows.delete(code); return reply(200,{success:true,profile:item.profile});
    });
  });
  return {server,issue};
}
let mountedStage="preflight";
async function main() {
  mountedStage='isolated-preflight';
  const tls=preflight();
  mountedStage='locale-catalog';
  const locale = require('../src/locales/en.json');
  const copy = locale.practiceAccount;
  const termsCopy = locale.termsGate;
  let syntheticConsentAcks=0;
  const acknowledge=async(session,worldId,userId,expectFresh)=>{
    if(await acknowledgeFixturePersonaTerms(session,{worldId,userId,expectFresh,copy:termsCopy}))syntheticConsentAcks++;
  };
  const verifyNative = (...flags) => {
    const stdout=execFileSync(process.execPath,[path.join(ROOT,'server/scripts/verifyPracticeNativeFixture.cjs'),
      '--run-disposable-native',...flags],{encoding:'utf8'});
    const report=stdout.split('\n').map(line=>{try{return JSON.parse(line);}catch{return {};}}).find(row=>row.ready);
    assert.ok(report, 'Native PG16 verification must succeed');
    return report;
  };
  mountedStage='native-preflight';
  const nativePreflight=verifyNative('--preflight-only');
  assert.equal(nativePreflight.publicConnect,'denied');
  assert.equal(nativePreflight.standardRoleConnect,'denied');
  mountedStage='browser-module';
  const { chromium } = require('playwright-core'); // existing dependency
  mountedStage='local-handoff-listener';
  const { server,issue }=createBackchannel(tls);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(9443,'127.0.0.1',resolve);});
  let browser;
  const marker=process.env.PRACTICE_NATIVE_MARKER;
  const contexts=[];
  const seeded=new Map();
  const blocked=new Set();
  try {
    mountedStage='sandboxed-chromium-launch';
    browser=await chromium.launch({headless:true, chromiumSandbox:true, executablePath:process.env.PRACTICE_FIXTURE_CHROMIUM});
    const session=async viewport=>{
      const context=await browser.newContext({viewport, serviceWorkers:'block',locale:'en-US'});
      contexts.push(context);
      await context.addInitScript(()=>{localStorage.setItem('oxs:language','en');
        localStorage.setItem('theme','light');
        localStorage.setItem('oxsteed_cookie_consent',JSON.stringify({version:'2026-10-13',essential:true,analytics:false,marketing:false,functional:false}));});
      await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===ORIGIN)return route.continue();
        blocked.add(url.origin);return route.abort();
      });
      const page=await context.newPage(); page.setDefaultTimeout(30000);
      let csrf='';
      const currentObservations=[];
      page.on('response',response=>{
        if(response.url().startsWith(ORIGIN+'/api/')){const next=response.headers()['x-csrf-token'];if(next)csrf=next;}
        if(response.url()===ORIGIN+'/api/practice/current'&&currentObservations.length<12){
          const resource=response.request().resourceType();
          const observation={type:['xhr','fetch'].includes(resource)?resource:'other',status:response.status()};
          currentObservations.push(observation);
          // Only fixed synthetic metadata; never print response bodies.
          void response.json().then(data=>{
            observation.success=data?.success===true;
            if(Array.isArray(data?.personas))observation.personas=Math.min(data.personas.length,99);
          }).catch(()=>{});
        }
      });
      async function api(route,method='GET', body) {
        assert.ok(route.startsWith('/api/'));
        return page.evaluate(async ({route,method,body,csrf})=>{
          const headers={}; if(csrf)headers['X-CSRF-Token']=csrf;
          let payload;
          if(body?.upload) {
            payload=new FormData();
            payload.append('file',new Blob([body.upload],{type:'application/pdf'}),'fixture.pdf');
            payload.append('purpose','general');
          } else if(body){headers['Content-Type']='application/json';payload=JSON.stringify(body);}
          const res=await fetch(route,{method,headers,body:payload,credentials:'same-origin',redirect:'error'});
          const text=await res.text();let data=null;try{data=JSON.parse(text);}catch{}
          return {status:res.status,data,text,cache:res.headers.get('cache-control')};
        },{route,method,body,csrf});
      }
      return {page,context,api,currentObservations};
    };
    const start=async(session,label)=>{
      const code=issue(label);
      await session.page.goto(ORIGIN+'/practice/enter#'+new URLSearchParams({code}));
      await session.page.waitForURL(url=>url.pathname==='/practice/home');
      assert.equal(new URL(session.page.url()).hash,'');
      const current=await session.api('/api/practice/current');
      assert.equal(current.status,200);
      assert.equal(current.data.world.displayName,`Synthetic World ${label}`);
      assert.deepEqual(current.data.personas.map(p=>p.persona).sort(),[...PRACTICE_PERSONAS].sort());
      assert.equal(new Set(current.data.personas.map(p=>p.userId)).size,12);
      const ids=current.data.personas;
      const customer=ids.find(p=>p.persona==='customer');assert.ok(customer);
      await acknowledge(session,current.data.world.id,customer.userId,true);
      await session.page.getByRole('heading',{name:copy.choosePersona,exact:true}).waitFor();
      await session.page.getByRole('region',{name:copy.banner,exact:true}).waitFor();
      for(const persona of ids) {
        const accessibleName=new RegExp('^'+copy.personas[persona.persona]);
        const button=session.page.locator('main').getByRole('button',{name:accessibleName});
        try { await button.waitFor(); }
        catch(error){
          // Mounted evidence only: fixed persona labels, counts/statuses, no
          // raw page text, DOM, response bodies, URLs, cookies or identities.
          try {
            const page=session.page;
            const bounded=async locator=>Math.min(await locator.count(),99);
            console.error(JSON.stringify({fixture:'mounted-persona-card-diagnostic',
              world:label==='A'?'A':'B',persona:PRACTICE_PERSONAS.includes(persona.persona)?persona.persona:'unknown',
              mains:await bounded(page.locator('main')),
              mainButtons:await bounded(page.locator('main').getByRole('button')),
              matchingRole:await bounded(page.getByRole('button',{name:accessibleName})),
              matchingMainRole:await bounded(button),
              matchingTextInMainButton:await bounded(page.locator('main button').filter({hasText:copy.personas[persona.persona]})),
              sampleLabelsInMain:await bounded(page.locator('main').getByText(copy.sampleIdentity,{exact:true})),
              knownActionFailure:await bounded(page.getByRole('alert').filter({hasText:copy.actionFailed})),
              currentRequests:session.currentObservations}));
          }catch { console.error('Mounted persona-card diagnostics unavailable'); }
          throw error;
        }
      }
      return {world:current.data.world.id,personas:ids,code};
    };
    mountedStage='handoff-and-personas';
    const a=await session({width:1280,height:900}), b=await session({width:390,height:844});
    const A=await start(a,'A'),B=await start(b,'B');
    assert.ok(normalizeWorldId(A.world)&&normalizeWorldId(B.world)&&A.world!==B.world);
    assert.equal(new Set([...A.personas,...B.personas].map(p=>p.userId)).size,24);
    mountedStage='persona-switches';
    // Verify real persona switches on each mounted page and exact auth identity.
    for(const [s,world] of [[a,A],[b,B]])for(const p of world.personas){
      await s.page.locator('main').getByRole('button',{name:new RegExp('^'+copy.personas[p.persona])}).click();
      await s.page.waitForURL(url=>url.pathname==='/');
      const who=await s.api('/api/auth/me');
      assert.equal(who.status,200); assert.equal((who.data.user||who.data).id,p.userId);
      const same=await s.api('/api/practice/current');
      assert.equal(same.data.world.id,world.world);
      await acknowledge(s,world.world,p.userId,p.persona!=='customer');
      await s.page.goto(ORIGIN+'/practice/home');
      await s.page.getByRole('heading',{name:copy.choosePersona,exact:true}).waitFor();
    }
    mountedStage='native-inbox';
    // Actual native capture function with same synthetic practice app-role DB;
    // no outbound provider or direct plaintext fixture inserts.
    for(const [w,label] of [[A,'A'],[B,'B']]){
      const seedEnv={...process.env};for(const key of ['MIGRATION_DATABASE_URL','PRACTICE_NATIVE_OWNER_URL','PRACTICE_NATIVE_STANDARD_PROBE_URL'])delete seedEnv[key];
      const stdout=execFileSync(process.execPath,[path.join(ROOT,'server/scripts/seedPracticeMountedFixture.cjs'),w.world,marker,label],{encoding:'utf8',env:seedEnv});
      const row=stdout.split('\n').map(line=>{try{return JSON.parse(line);}catch{return {};}}).find(row=>row.fixtureMessageId);
      assert.ok(row?.fixtureMessageId);seeded.set(label,row.fixtureMessageId);
    }
    const nativeWorldProof=verifyNative();
    assert.equal(nativeWorldProof.worldCount,2);
    for(const [s,label,foreign] of [[a,'A','B'],[b,'B','A']]){
      await s.page.goto(ORIGIN+'/practice/inbox');
      const own=s.page.locator('article').filter({hasText:`Synthetic fixture ${marker} world ${label}`});
      await own.waitFor();
      assert.equal(await s.page.locator('article').filter({hasText:`Synthetic fixture ${marker} world ${foreign}`}).count(),0);
      await own.getByRole('button',{name:copy.markRead,exact:true}).click();
      await own.getByRole('button',{name:copy.markRead,exact:true}).waitFor({state:'detached'});
      const denied=await s.api('/api/practice/inbox/'+seeded.get(foreign)+'/read','POST',{});
      assert.equal(denied.status,404);
    }
    mountedStage='private-upload-and-hash';
    // Real synthetic uploads: only own world may read the signed app URL.
    function fixturePdf(label) {
      // Minimal valid single-page PDF, ASCII bytes including distinct comment
      // and correct xref offsets. No real document or identity data.
      let pdf=`%PDF-1.4\n% Synthetic upload ${marker} ${label}\n`;
      const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>'];
      const offsets=[0];
      for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}
      const xref=Buffer.byteLength(pdf);
      pdf+='xref\n0 4\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
      return pdf+`trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    }
    async function upload(s,label){
      const data=fixturePdf(label);
      const up=await s.api('/api/upload','POST',{upload:data});
      assert.equal(up.status,201);assert.equal(up.data.visibility,'private');
      const url=new URL(up.data.url,ORIGIN);assert.equal(url.origin,ORIGIN);
      assert.ok(url.pathname.startsWith('/api/'));
      const route=url.pathname+url.search;
      const own=await s.api(route);assert.equal(own.status,200);assert.equal(own.text,data);
      assert.ok(up.data.key.startsWith('practice-worlds/'));
      return {route,data,key:up.data.key};
    }
    const fileA=await upload(a,'A'),fileB=await upload(b,'B');
    const hashEnv={...process.env};for(const key of ['MIGRATION_DATABASE_URL','PRACTICE_NATIVE_OWNER_URL','PRACTICE_NATIVE_STANDARD_PROBE_URL'])delete hashEnv[key];
    const hashOutput=execFileSync(process.execPath,[path.join(ROOT,'server/scripts/checkPracticeMountedHashFixture.cjs'),
      '--check-disposable-local-hash',A.world,fileA.key],{encoding:'utf8',env:hashEnv});
    const hashProof=hashOutput.split('\n').map(line=>{try{return JSON.parse(line);}catch{return {};}}).find(row=>row.localHashOnly);
    assert.ok(hashProof?.ready&&hashProof.localHashOnly);
    for(const [s,file] of [[a,fileB],[b,fileA]]){
      const denied=await s.api(file.route);assert.ok([401,403,404,410].includes(denied.status));assert.ok(!denied.text.includes(file.data));
    }
    mountedStage='reset-stale-session-and-replay';
    const saved=await a.context.storageState();
    const reset=a.page.getByRole('region',{name:copy.banner,exact:true}).getByRole('button',{name:copy.reset,exact:true});
    a.page.once('dialog',dialog=>dialog.accept());await reset.click();
    await a.page.waitForURL(url=>url.pathname==='/practice/home');
    const newA=await a.api('/api/practice/current');assert.equal(newA.status,200);
    assert.ok(newA.data.world.id!==A.world);assert.equal(newA.data.personas.length,12);
    const resetCustomer=newA.data.personas.find(p=>p.persona==='customer');assert.ok(resetCustomer);
    await acknowledge(a,newA.data.world.id,resetCustomer.userId,true);
    assert.equal(syntheticConsentAcks,25);
    const oldFile=await a.api(fileA.route);assert.ok([401,403,404,410].includes(oldFile.status));
    const inbox=await a.api('/api/practice/inbox');assert.ok(!inbox.data.messages.some(m=>m.id===seeded.get('A')));
    const unchanged=await b.api('/api/practice/current');assert.equal(unchanged.data.world.id,B.world);
    assert.equal((await b.api(fileB.route)).text,fileB.data);
    const bInbox=await b.api('/api/practice/inbox');assert.ok(bInbox.data.messages.some(m=>m.id===seeded.get('B')));
    const stale=await session({width:390,height:844});await stale.context.addCookies(saved.cookies);
    await stale.page.goto(ORIGIN+'/practice/home');
    assert.ok([401,403,404,410].includes((await stale.api('/api/practice/current')).status));
    const replay=await session({width:390,height:844});
    const replayResponse=replay.page.waitForResponse(response=>response.url()===ORIGIN+'/api/practice/enter');
    await replay.page.goto(ORIGIN+'/practice/enter#'+new URLSearchParams({code:A.code}));
    assert.equal((await replayResponse).status(),410);
    await replay.page.getByRole('alert').filter({hasText:copy.handoffExpired}).waitFor();
    mountedStage='physical-cleanup';
    const cleanupOutput=execFileSync(process.execPath,[path.join(ROOT,'server/scripts/verifyPracticeMountedCleanupFixture.cjs'),
      '--verify-disposable-cleanup',A.world,newA.data.world.id,B.world,fileA.key,fileB.key],{encoding:'utf8',timeout:180000});
    const physical=cleanupOutput.split('\n').map(line=>{try{return JSON.parse(line);}catch{return {};}}).find(row=>row.fixture==='physical-cleanup');
    assert.ok(physical?.ready&&physical.retiredWorldRowsRemoved&&physical.activeWorldsPreserved&&physical.activeObjectPreserved&&physical.triggerModesRestored);
    assert.equal((await b.api(fileB.route)).text,fileB.data);
    console.log(JSON.stringify({ready:true,twoWorlds:true,personas:24,mountedSwitches:24,syntheticConsentAcks,privateInbox:true,privateUploads:true,
      resetAndOldSessionRevocation:true,oneUseHandoff:true,nativePg16Proof:true,physicalCleanup:physical,localHashOnly:hashProof.localHashOnly,blockedBrowserOrigins:[...blocked].sort(),
      scope:'local fixture handoff and S3 emulator; standard-app handoff, real bucket IAM and deployed provider certification still separate'}));
  } finally {
    for(const c of contexts)await c.close().catch(()=>{});
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
if(require.main===module) main().catch(error=>{
  const report=describeMountedFailure(mountedStage,error);
  if(mountedStage==='sandboxed-chromium-launch'){
    // Probe actual user-namespace availability only within the same isolated
    // unprivileged process after a genuine browser launch failure. No change
    // to host policy, capabilities, egress, browser flags, or app readiness.
    const probe=spawnSync('unshare',['--user','--map-root-user','/usr/bin/true'],{stdio:'ignore',timeout:5000});
    report.userNamespace=probe.status===0?'available':probe.error?'probe-unavailable':'refused';
  }
  console.error(JSON.stringify(report));process.exitCode=1;
});

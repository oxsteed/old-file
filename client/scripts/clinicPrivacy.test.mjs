import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeTemplate,safeProps } from '../src/growth/tracker.mjs';
const load = suffix => import('../src/utils/clinicPrivacy.mjs?case='+suffix);

test('exclude clinic route, encoded alias, API and exact template; normal pages preserved', async()=>{
  const { isClinicPath,clinicReference } = await load('paths');
  for(const path of ['/clinic','/clinic/fixture','/CLINIC/fixture','/%63linic/fixture','/api/clinic/fixture','https://oxsteed.test/clinic/fixture?secret=fixture']){
    assert.equal(isClinicPath(path),true,path);
    assert.equal(routeTemplate(path,['/:slug','/clinic/:id']),null,path);
  }
  for(const path of ['/clinic-public','/clinics','/jobs/123'])assert.equal(isClinicPath(path),false,path);
  assert.equal(clinicReference('GET /api/clinic/fixture'),true);
  assert.equal(routeTemplate('/ordinary-slug',['/:slug']), '/:slug');
  assert.equal(safeProps('page.view',{route:'/clinic/:id'},{'page.view':['route']},['/clinic/:id']),null);
});

test('initial clinic document cannot send or flush Sentry transport', async()=>{
  const saved=globalThis.window;
  try{
    globalThis.window={location:{pathname:'/clinic/fixture'}};
    const m=await load('direct');
    const calls=[];
    const transport=m.clinicPrivateTransport({send:async e=>calls.push(e),flush:async()=>calls.push('flush')});
    assert.equal(m.clinicTelemetryPrivate(),true);
    await transport.send('synthetic-replay');await transport.flush();
    assert.deepEqual(calls,[]);
    globalThis.window.location.pathname='/jobs';
    assert.equal(m.clinicTelemetryPrivate(),true);
    await transport.send('late synthetic error');
    assert.deepEqual(calls,[]);
  }finally{globalThis.window=saved;}
});

test('ordinary document sends normally; SPA entry blocks prior replay flush, waits on one stop, remains private on exit',async()=>{
  const saved=globalThis.window;
  try{
    globalThis.window={location:{pathname:'/jobs'}};
    const m=await load('transition');
    const calls=[];
    const transport=m.clinicPrivateTransport({send:async e=>calls.push(e),flush:async()=>calls.push('flush')});
    await transport.send('ordinary');await transport.flush();
    assert.deepEqual(calls,['ordinary','flush']);
    let release,stopCount=0;
    m.registerClinicRecordingStop(()=>{stopCount++;return new Promise(r=>{release=r;});});
    // Route change is already protected before mounted effect executes.
    globalThis.window.location.pathname='/clinic/fixture';
    await transport.send('navigation breadcrumb');
    assert.deepEqual(calls,['ordinary','flush']);
    const pending=m.enterClinicPrivacy();await Promise.resolve();
    assert.equal(stopCount,1);
    assert.equal(m.enterClinicPrivacy(),pending);
    await transport.send('stop-triggered replay');await transport.flush();
    assert.deepEqual(calls,['ordinary','flush']);
    release();await pending;
    globalThis.window.location.pathname='/jobs';
    assert.equal(m.clinicTelemetryPrivate(),true);
    await transport.send('late fixture error');
    assert.deepEqual(calls,['ordinary','flush']);
    const fresh=await load('fresh');
    assert.equal(fresh.clinicTelemetryPrivate(),false);
  }finally{globalThis.window=saved;}
});

test('failed replay stop fails closed for entire document, no retries resume private recording',async()=>{
  const saved=globalThis.window;
  try{
    globalThis.window={location:{pathname:'/clinic'}};
    const m=await load('stop-error');
    let stopCount=0;
    m.registerClinicRecordingStop(()=>{stopCount++;throw Error('fixture failed');});
    await assert.rejects(m.enterClinicPrivacy(),/fixture failed/);
    await assert.rejects(m.enterClinicPrivacy(),/fixture failed/);
    assert.equal(stopCount,1);assert.equal(m.clinicTelemetryPrivate(),true);
  }finally{globalThis.window=saved;}
});

test('instrument and clinic client bind the privacy fence before probes and do not send identifiers in lookup URLs',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const instrument=source('src/instrument.jsx');
  assert.match(instrument,/clinicInitial\s*=\s*clinicTelemetryPrivate\(\)/);
  const replay=source('src/utils/maskedReplay.js');
  assert.match(replay,/maskAllText: true, maskAllInputs: true, blockAllMedia: true/);
  assert.match(replay,/beforeAddRecordingEvent: event => clinicTelemetryPrivate\(\) \? null : event/);
  assert.match(instrument,/import\('\s*\.\/utils\/maskedReplay'\)/);
  assert.match(instrument,/blocked: clinicTelemetryPrivate/);
  assert.match(source('src/utils/deferredReplay.mjs'),/if \(replay \|\| blocked\(\)\) return;/);
  assert.match(instrument,/Sentry\.addIntegration\(replay\)/);
  assert.match(instrument,/clinicPrivateTransport\(Sentry\.makeFetchTransport\(options\)\)/);
  assert.match(instrument,/registerClinicRecordingStop\(recorder\.stop\)/);
  assert.match(instrument,/beforeSendTransaction:\s*scrubEvent/);
  const gate=source('src/pages/clinic/ClinicLaunchGate.jsx');
  assert.match(gate,/enterClinicPrivacy\(\)\.then\(\(\)=>alive && viewerId \? api\.get\('\/clinic\/availability'\)/);
  const api=source('src/api/clinic.js');
  assert.match(api,/api\.post\(`\/clinic\/\$\{clinicId\}\/patients\/by-phone`,\s*\{ phone \}\)/);
  assert.match(api,/api\.post\(`\/clinic\/\$\{clinicId\}\/patients\/by-code`,\s*\{ code \}\)/);
  assert.doesNotMatch(api,/api\.get\(`\/clinic\/\$\{clinicId\}\/patients\/by-(?:phone|code)/);
  const logger=source('src/utils/frontendLogger.js');
  assert.match(logger,/function output\(level, entry\)\s*\{\s*if \(clinicTelemetryPrivate\(\)\) return/);
});

test('deferred replay cannot reattach after the clinic latch, even while its SDK import is held',async()=>{
  const {createReplayAttachment}=await import('../src/utils/deferredReplay.mjs');
  let privateDocument=false, created=0, added=0, stopped=0, release;
  const held=new Promise(resolve=>{release=resolve});
  const recorder=createReplayAttachment({
    blocked:()=>privateDocument,load:()=>held,
    add:()=>{added++},
  });
  const pending=recorder.attach();
  assert.equal(recorder.attach(),pending);
  privateDocument=true;
  await recorder.stop();
  release({createReplay:()=>{created++;return{stop:()=>{stopped++}}}});
  await pending;
  assert.equal(created,0); assert.equal(added,0); assert.equal(stopped,0);
  await recorder.attach(); assert.equal(created,0);
});
test('normal late replay starts once, stops on privacy entry; failures are optional',async()=>{
  const {createReplayAttachment}=await import('../src/utils/deferredReplay.mjs');
  let hidden=false,created=0,added=0,stopped=0;
  const recorder=createReplayAttachment({
    blocked:()=>hidden,load:async()=>({createReplay:()=>{created++;return{stop:()=>{stopped++}}}}),
    add:()=>{added++},
  });
  await recorder.attach();await recorder.attach();
  assert.equal(created,1);assert.equal(added,1);
  hidden=true;await recorder.stop();await recorder.attach();
  assert.equal(created,1);assert.equal(stopped,1);
  const failure=createReplayAttachment({blocked:()=>false,load:()=>Promise.reject(Error('synthetic asset failure')),add:()=>assert.fail()});
  await failure.attach();
});

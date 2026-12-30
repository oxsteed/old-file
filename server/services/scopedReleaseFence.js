'use strict';
// Canonical temporary scoped rollout-only safety mechanism. This is not a product launch
// switch, a pricing authority, or a payment/withdrawal policy. The stable
// TCP edge cannot inspect HTTP paths, so guard the actual service operations.
const fs = require('node:fs');
const path = require('node:path');
const AppError = require('../utils/appError');
const CONTROL_DIRECTORY = '/app/server/runtime/release-metadata';
// Fixed source allowlist. No request, env or caller-chosen file can add a
// scope, operation, control path or diagnostic. Independent generations
// retain independent admission counters in every process.
const DEFINITIONS = Object.freeze({
  stationParcel: Object.freeze({
    operations: Object.freeze(['stationConfirm','cashbackConfigWrite','parcelQuote','parcelCreate','parcelConfigWrite']),
    controlFilename: 'station-parcel-release-fence.json',
    deny: () => { throw new AppError('This Station or parcel operation is temporarily unavailable during an update.',503,'station_parcel_release_fenced'); },
  }),
  businessInvoiceManual: Object.freeze({
    operations: Object.freeze(['submitProof','confirmPayment']),
    controlFilename: 'business-invoice-manual-release-fence.json',
    deny: (_req,res) => {
      if(typeof res.set==='function')res.set('Cache-Control','no-store');
      return res.status(503).json({error:'Manual business invoice payment review is temporarily unavailable during an update. Reload before retrying.',code:'business_invoice_manual_release_fenced'});
    },
  }),
});
function definition(scope){if(!Object.hasOwn(DEFINITIONS,scope))throw TypeError('unknown fenced scope');return DEFINITIONS[scope];}
const H = /^[a-f0-9]{64}$/;
function decodeState(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 256) throw Error('invalid fence');
  const raw = bytes.toString('utf8');
  const value = JSON.parse(raw);
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).sort().join(',') !== 'generation,state,version' ||
      value.version !== 1 || typeof value.generation !== 'string' || !H.test(value.generation) ||
      !['open','closed'].includes(value.state)) throw Error('invalid fence');
  // Reject duplicate keys, alternate encodings and ambiguous controls.
  if (raw !== JSON.stringify({generation:value.generation,state:value.state,version:1})+'\n') throw Error('invalid fence');
  return Object.freeze({state:value.state,generation:value.generation});
}
function readControl(scope) {
  const file = path.join(CONTROL_DIRECTORY,definition(scope).controlFilename);
  // The existing Docker metadata volume is mounted read-only to the app;
  // operator must verify actual mount, owner and exact bytes on each host
  // before the guard-only release. No user/request/env path override.
  const dir = fs.lstatSync(path.dirname(file));
  if (!dir.isDirectory() || dir.isSymbolicLink() || dir.uid !== 0 || (dir.mode & 0o022)) throw Error('invalid fence directory');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== 0 || st.nlink !== 1 || (st.mode & 0o022) || st.size <= 0 || st.size > 256) throw Error('invalid fence file');
    // Read the exact opened inode, not a second path lookup.
    const buffer = Buffer.alloc(257);
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (count !== st.size) throw Error('changed fence');
    return decodeState(buffer.subarray(0, count));
  } finally { fs.closeSync(fd); }
}
function createFence(scope,{readState}) {
  const spec=definition(scope);
  if(typeof readState!=='function')throw TypeError('fence reader required');
  const active = Object.fromEntries(spec.operations.map(name=>[name,0]));
  const current=()=>{try {
    const x=readState();
    if (!x || !['open','closed','local-not-enforced'].includes(x.state) ||
      (x.state==='local-not-enforced'?x.generation!==null:(typeof x.generation!=='string'||!H.test(x.generation)))) throw Error('invalid fence');
    return x;
  } catch { return {state:'invalid',generation:null}; }};
  function wrap(name, fn) {
    if (!Object.hasOwn(active,name) || typeof fn!=='function') throw TypeError('unknown fenced operation');
    return async function guardedOperation(...args) {
      // No asynchronous gap between decision and accounting. If a request
      // disconnects, retain its active count until the actual service Promise
      // finishes (including transaction commit/rollback). No socket-based
      // counters, no automatic retry and no cancellation of admitted work.
      const decision=current();
      if (!['open','local-not-enforced'].includes(decision.state)) {
        return spec.deny(...args);
      }
      active[name]++;
      try { return await fn.apply(this,args); }
      finally { active[name]--; }
    };
  }
  function status() {
    const x=current(), counts={...active};
    return {version:1,state:x.state,generation:x.generation,active:counts,
      activeTotal:Object.values(counts).reduce((a,b)=>a+b,0),pid:process.pid};
  }
  return Object.freeze({wrap,status});
}
// Exact production file; local tests/development retain existing workflow.
// Unknown/missing NODE_ENV is enforced, not a bypass.
const singletons = Object.freeze(Object.fromEntries(Object.keys(DEFINITIONS).map(scope=>[
  scope,createFence(scope,{readState:()=>['test','development'].includes(process.env.NODE_ENV)
    ? {state:'local-not-enforced',generation:null} : readControl(scope)}),
])));
function forScope(scope){definition(scope);return singletons[scope];}
function localOnly(req) {
  const loop = value=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(value);
  return loop(req?.socket?.remoteAddress)&&loop(req?.socket?.localAddress)&&
    !['forwarded','x-forwarded-for','x-real-ip','cf-connecting-ip','x-forwarded-host','x-forwarded-proto']
      .some(k=>Object.hasOwn(req.headers||{},k));
}
function localStatus(scope) {
  const fence=forScope(scope);
  return function scopedLocalStatus(req,res){
    // Mounted as fixed exact routes before public origin middleware.
    // Raw loopback only, never trust proxy headers or req.ip.
    if (!localOnly(req)) return res.status(404).end();
    res.set('Cache-Control','no-store');
    return res.json(fence.status());
  };
}
module.exports={forScope,localStatus,createFence,decodeState,localOnly};

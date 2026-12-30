'use strict';
// Fixed labels and source line numbers only. Playwright errors can contain
// full command lines, paths, URLs or authentication material. Never print one.
const stages=new Set(['preflight','isolated-preflight','locale-catalog','native-preflight','browser-module',
  'local-handoff-listener','sandboxed-chromium-launch','handoff-and-personas','persona-switches','native-inbox',
  'private-upload-and-hash','reset-stale-session-and-replay','physical-cleanup']);
const codes=new Set(['ERR_ASSERTION','MODULE_NOT_FOUND','ENOENT','EACCES','EPERM','EADDRINUSE','EADDRNOTAVAIL',
  'ECONNREFUSED','ETIMEDOUT','ERR_INVALID_ARG_TYPE','ERR_OSSL_PEM_NO_START_LINE']);
const names=new Set(['Error','TypeError','TimeoutError','TargetClosedError','AssertionError']);
const signals=[
  ['no-usable-sandbox',/No usable sandbox/i],
  ['namespace-operation-not-permitted',/Failed to move to new namespace[^\n]*Operation not permitted|unshare[^\n]*Operation not permitted/i],
  ['sandbox-setuid-denied',/SUID sandbox helper binary was found, but is not configured correctly|The setuid sandbox is not running as root/i],
  ['user-namespace-restriction',/unprivileged_userns_clone|apparmor_restrict_unprivileged_userns|user namespace creation (?:is disabled|failed|denied)/i],
  ['chrome-sandbox-required',/Running as root without --no-sandbox is not supported/i],
  ['browser-executable-missing',/Executable doesn.t exist|browserType.launch: Failed to launch.*ENOENT/i],
  ['browser-runtime-library-missing',/error while loading shared libraries|Host system is missing dependencies/i],
  ['browser-closed',/Target page, context or browser has been closed|Browser closed/i],
  ['browser-launch-timeout',/browserType.launch: Timeout/i],
  ['certificate-authority-invalid',/ERR_CERT_AUTHORITY_INVALID/i],
  ['browser-navigation-timeout',/page.goto: Timeout/i],
];
function describeMountedFailure(stage,error){
  const message=typeof error?.message==='string'?error.message.slice(0,100000):'';
  const stack=typeof error?.stack==='string'?error.stack.slice(0,100000):'';
  const frames=new Set();
  for(const match of stack.matchAll(/\/client\/scripts\/practiceMountedAcceptance\.fixture\.cjs:(\d{1,5}):\d{1,5}/g)){
    if(frames.size<8)frames.add(Number(match[1]));
  }
  return {fixture:'mounted-browser-diagnostic',stage:stages.has(stage)?stage:'unknown',
    error:codes.has(error?.code)?error.code:names.has(error?.name)?error.name:'unclassified',
    signals:signals.filter(([,pattern])=>pattern.test(message)).map(([label])=>label),fixtureLines:[...frames]};
}
module.exports={describeMountedFailure};

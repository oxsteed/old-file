'use strict';
const fs=require('fs');
const path=require('path');
const {ACCESS_COOKIE_NAME,REFRESH_COOKIE_NAME}=require('../utils/authCookies');
const PREVIEW_ROUTES=new Set(['/','/login','/join']);
const escapeHtml=value=>String(value||'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const localeKeys=new Set(['lang','lng','locale']);
let cached;

function hasSessionEvidence(req) {
  const h=req.headers||{};
  const cookies=String(h.cookie||'').split(';').map(value=>value.trim().split('=')[0]);
  return Boolean(req.user||req.csrfIdentity||h.authorization||cookies.includes(ACCESS_COOKIE_NAME)||cookies.includes(REFRESH_COOKIE_NAME));
}
function selectLanguage(req, available) {
  const raw=req.query?.lang||req.query?.lng||req.query?.locale;
  const normalize=value=>String(value||'').trim().toLowerCase().split(/[-_]/)[0];
  if(raw)return available.includes(normalize(raw))?normalize(raw):'en';
  // Express returns quality-ordered languages, matching normal browser order.
  const preferred=typeof req.acceptsLanguages==='function'?req.acceptsLanguages():String(req.headers?.['accept-language']||'').split(',').map(v=>v.split(';')[0]);
  for(const value of preferred||[]){const code=normalize(value);if(available.includes(code))return code;}
  return 'en';
}
function previewEligible(route,req) {
  return PREVIEW_ROUTES.has(route)&&String(req.hostname||'').toLowerCase()!=='status.oxsteed.com'&&
    !hasSessionEvidence(req)&&Object.keys(req.query||{}).every(key=>localeKeys.has(key));
}
function loadPreview() {
  if(cached)return cached;
  try {return cached=JSON.parse(fs.readFileSync(path.join(__dirname,'../../client/dist/.vite/public-startup.json'),'utf8'));}
  catch {return null;}
}
// This is a cache-safe anonymous visual snapshot, never session evidence.
// Preserve no-JS marketing shells and all metadata, and do not send a
// guest snapshot when a web credential is present (even if expired).
function decoratePublicStartup(html,route,req,res,data=loadPreview(),policy={safe:true}) {
  if(!PREVIEW_ROUTES.has(route))return html;
  if(typeof res.vary==='function'){res.vary('Cookie');res.vary('Accept-Language');}
  else res.set('Vary','Cookie, Accept-Language');
  if(hasSessionEvidence(req))res.set('Cache-Control','private, no-store');
  if(!policy?.safe||!previewEligible(route,req)||!data?.html?.[route])return html;
  const language=selectLanguage(req,Object.keys(data.html[route]));
  let content=data.html[route][language];
  if(typeof content==='string'){
    const hidden=new Set(policy.hiddenNavigation||[]);
    content=content.replace(/<a\b[^>]*\sdata-ox-preview-nav="([^"<>]+)"[^>]*>[\s\S]*?<\/a>/gi,(anchor,destination)=>hidden.has(destination)?'':anchor.replace(/\sdata-ox-preview-nav="[^"<>]+"/g,''));
  }
  if(!content||!html.includes('<div id="root">'))return html;
  // CDN handling of Cookie/Accept-Language Vary is not a session boundary.
  // A snapshot is intentionally document-local and must never be shared or
  // replayed from a cache after identity or visibility changes.
  res.set('Cache-Control','private, no-store');
  // Inline safe URL-free emitted route CSS, avoiding extra render-blocking
  // network requests. Once the real route imports its own CSS, the preview
  // bootstrap removes these temporary rules before the next paint.
  const needed=(data.styles?.[route]||[]).filter(href=>/^\/assets\/[\w.-]+\.css$/.test(href)&&!html.includes('href="'+href+'"'));
  const inline=[],linked=[];
  for(const href of needed){
    const source=data.cssText?.[href];
    if(typeof source==='string'&&!/url\s*\(|@import|<\/style/i.test(source))inline.push(source);
    else linked.push(`<link rel="stylesheet" crossorigin="anonymous" href="${href}">`);
  }
  const links=linked.join('')+(inline.length?`<style id="ox-preview-css">${inline.join('\n')}</style>`:'');
  const direction=['ar','ur'].includes(language)?'rtl':'ltr';
  const recovery=data.recovery?.[language]||data.recovery?.en;
  // Recovery belongs to the document, not the unavailable JS entry. It is
  // outside the inert preview and hidden until the trusted bootstrap timeout.
  const recoveryMarkup=recovery?`<section id="ox-preview-recovery" lang="${language}" dir="${direction}" aria-labelledby="ox-preview-recovery-title" hidden><div><h1 id="ox-preview-recovery-title" tabindex="-1">${escapeHtml(recovery.title)}</h1><p role="alert">${escapeHtml(recovery.message)}</p><button id="ox-preview-retry" type="button">${escapeHtml(recovery.retry)}</button></div></section>`:'';
  const preview=`<div id="ox-public-preview" lang="${language}" dir="${direction}" aria-hidden="true" inert>${content}</div><span id="ox-preview-status" lang="${language}" dir="${direction}" role="status" aria-live="polite">${escapeHtml(data.loading?.[language]||data.loading?.en)}</span>${recoveryMarkup}`;
  return html.replace('</head>',links+'</head>').replace('<div id="root">',preview+'<div id="root">');
}
module.exports={decoratePublicStartup,previewEligible,hasSessionEvidence,selectLanguage,loadPreview};

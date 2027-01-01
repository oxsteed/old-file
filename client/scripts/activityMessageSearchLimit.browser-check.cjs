'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const locale=lang=>require('../src/locales/'+lang+'.json').activity;
test('actual Activity page separately reports encrypted message and notification search limits in English and Arabic, keeps other results and clears on filter change',async()=>{
 const mocks={
  '../components/Navbar':{loader:'jsx',contents:'export default function Navbar(){return null}'},
  '../components/Footer':{loader:'jsx',contents:'export default function Footer(){return null}'},
  '../components/PageMeta':{loader:'jsx',contents:'export default function PageMeta(){return null}'},
  '../components/ConfirmPaymentReceiptModal':{loader:'jsx',contents:'export default function ConfirmPaymentReceiptModal(){return null}'},
  '../components/ui/Skeleton':{loader:'jsx',contents:'export const SkeletonList=()=>null;'},
  '../hooks/useAuth':{loader:'js',contents:'export const useAuth=()=>({user:{id:"fixture",role:"customer"}});'},
  '../hooks/useNotifications':{loader:'js',contents:'const stable=async()=>{};export default ()=>({unreadCount:0,markAsReadOrThrow:stable,markAllAsReadOrThrow:stable,refresh:stable});'},
  '../lib/format':{loader:'js',contents:'export const formatDateTime=()=>"";export const formatMoney=()=>"";'},
  '../lib/moneyExact':{loader:'js',contents:'export const moneyMinor=()=>"";'},
  '../shared/notificationDestinations.js':{loader:'js',contents:'export const openNotificationDestination=()=>{};'},
  'react-i18next':{loader:'js',contents:`const t=key=>key.split('.').reduce((v,k)=>v?.[k],{activity:window.__activity})||key;
    const i18n={language:window.__lang};export const useTranslation=()=>({t,i18n});`},
  '../api/axios':{loader:'js',contents:`export default {get:async(url,{params}={})=>{
    if(url.includes('payment-requests'))return {data:{paymentRequests:[]}};
    const limited=Boolean(params?.q)&&['all','notifications'].includes(params.filter);
    const bodyLimited=Boolean(params?.q)&&['all','messages'].includes(params.filter);
    const events=params.filter==='messages'?[]:[{id:'ordinary-fixture',source:'notification',sourceId:'2',type:'notification',title:'Ordinary matching fixture',subtitle:'Retained result',eventAt:'2026-01-01T00:00:00Z',isUnread:false}];
    return {data:{events,nextCursor:null,hasMore:false,
      contract:{sources:[{key:'notifications',status:limited?'degraded':'ok',errorCode:limited?'new_message_notification_encrypted_search_not_available':null,count:events.length},
        {key:'messages',status:bodyLimited?'degraded':'ok',errorCode:bodyLimited?'primary_message_encrypted_search_not_available':null,count:0}]}}};
  }};`},
 };
 const result=await build({
  stdin:{contents:`import React from 'react';import{createRoot}from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import Activity from './src/pages/ActivityPage.jsx';
    createRoot(document.getElementById('root')).render(<MemoryRouter><Activity/></MemoryRouter>);`,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},
  bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'activity-fixture',setup(b){
   b.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'fixture'}:null);
   b.onLoad({filter:/.*/,namespace:'fixture'},args=>mocks[args.path]);
  }}],
 });
 const script=result.outputFiles[0].text;
 const server=http.createServer((req,res)=>{
  if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});return res.end(script);}
  const lang=req.url.includes('ar')?'ar':'en';
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
  res.end('<!doctype html><html lang="'+lang+'" dir="'+(lang==='ar'?'rtl':'ltr')+'"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div><script>window.__lang='+JSON.stringify(lang)+';window.__activity='+JSON.stringify(locale(lang)).replace(/</g,'\\u003c')+';</script><script src="/fixture.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  for(const lang of ['en','ar']){
   const page=await browser.newPage({viewport:{width:lang==='ar'?320:390,height:800}});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto('http://127.0.0.1:'+server.address().port+'/'+lang);
   const notice=page.getByText(locale(lang).messageNotificationSearchLimited,{exact:true});
   const messageNotice=page.getByText(locale(lang).messageBodySearchLimited,{exact:true});
   await page.getByText('Ordinary matching fixture').waitFor();
   assert.equal(await notice.count(),0);assert.equal(await messageNotice.count(),0);
   await page.locator('input[type=search]').fill('fixture');
   await notice.waitFor({state:'visible'});await messageNotice.waitFor({state:'visible'});
   assert.equal(await notice.getAttribute('role'),'status');assert.equal(await messageNotice.getAttribute('role'),'status');
   assert.equal(await page.getByText('Ordinary matching fixture').isVisible(),true);
   await page.getByRole('button',{name:locale(lang).filters.messages,exact:true}).click();
   await notice.waitFor({state:'hidden'});await messageNotice.waitFor({state:'visible'});
   assert.equal(await page.getByText('Ordinary matching fixture').count(),0);
   assert.equal(await page.getByText(locale(lang).searchEmptyTitle,{exact:true}).count(),0);
   await page.getByRole('button',{name:locale(lang).filters.notifications,exact:true}).click();
   await messageNotice.waitFor({state:'hidden'});await notice.waitFor({state:'visible'});
   await page.getByText('Ordinary matching fixture').waitFor({state:'visible'});
   await page.getByRole('button',{name:locale(lang).filters.bids,exact:true}).click();
   await notice.waitFor({state:'hidden'});await messageNotice.waitFor({state:'hidden'});
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});

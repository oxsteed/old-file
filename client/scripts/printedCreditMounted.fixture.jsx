import React from 'react';
import { createRoot } from 'react-dom/client';
import QRCodeStyling from 'qr-code-styling';
import PrintedCredit from '../src/components/credit/PrintedCredit.jsx';
import { decodeLocalFrame } from '../src/components/credit/printedQrScanner.js';
import { printCopy } from '../src/components/credit/printCopy.js';
const params=new URLSearchParams(location.search);
window.fixture={
 lang:params.get('lang')||'en',actor:params.get('actor')||'cashier',initial:params.get('initial')||'merchant',
 data:{terminals:[{id:'counter',name:'Synthetic merchant',refund:true}],sales:[],mine:[],jobs:[],stations:[{id:'00000000-0000-4000-8000-000000000001',name:'Synthetic Station'}]},
 calls:[], printed:0, streamStops:0, hold:false, release:null, failRequest:false, commitRequest:false,
};
const f=fixture;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const card={id:id(2),status:'active',currencyCode:'HTG',credentialLast4:'4321'};
f.token=btoa(JSON.stringify({iss:'oxsteed-credit',purpose:'printed-payment-v1',ref:id(3),version:1,exp:'2030-01-01T00:00:00.000Z'})).replace(/=+$/,'').replaceAll('+','-').replaceAll('/','_')+'.'+'A'.repeat(86);
const c=document.createElement('canvas');c.width=240;c.height=300;
const context=c.getContext('2d');context.fillStyle='#5a82aa';context.fillRect(0,0,240,300);
f.photo=c.toDataURL('image/png');
const qr = new QRCodeStyling({width:640,height:640,type:'canvas',margin:50,data:f.token,qrOptions:{errorCorrectionLevel:'M'}});
const ready = qr.getRawData('png').then(async blob=>{f.qrBytes=Array.from(new Uint8Array(await blob.arrayBuffer()));f.qrImage=await createImageBitmap(blob);});
f.decodeLocalFrame=decodeLocalFrame;
f.copy=printCopy(f.lang);
window.print=()=>f.printed++;
window.confirm=()=>true;
window.api={
 async get(path){
  f.calls.push({method:'get',path});
  if(f.failRead)throw Error('synthetic offline status');
  return {data:structuredClone(f.data)};
 },
 async post(path,body){
  f.calls.push({method:'post',path,body});
  const action=path.split('/').at(-1);
  if(action==='receipt') {
    const found=f.data.sales.find(row=>row.id===body.id);
    if(!found){const error=Error();error.response={status:404};throw error;}
    return {data:{found}};
  }
  if(action==='scan'){
    const row={...body,id:body.id,editionId:id(3),merchant:'Synthetic merchant',state:'photo',last4:'4321',createdAt:new Date().toISOString(),mine:false};
    delete row.token;f.data.sales=[row];
    if(f.failScan){f.failRead=true;throw Error('synthetic lost scan response');}
    return {data:{...row,photo:f.photo,name:'Synthetic holder'}};
  }
  if(action==='decision'){
    const row=f.data.sales.find(s=>s.id===body.id);row.state=body.action==='match'?'confirm':'cancelled';
    return {data:row};
  }
  if(action==='approve'){
    const row=f.data.sales.find(s=>s.id===body.id);row.state='paid';row.transactionId='fixture-transaction';row.paidAt=new Date().toISOString();
    return {data:row};
  }
  if(action==='closeout')return {data:{reconciliationRequiredCount:1,totals:[{
    currency:'HTG',entries:'3',gross:'15025',refunds:'5025',externalRefunds:'5025',disputeCredits:'500',adjustmentCount:'1',net:'10000',
  }]}};
  if(action==='request'){
    if(f.commitRequest||!f.failRequest)f.data.mine=[{id:body.id,cardId:body.cardId,last4:'4321',state:'review',version:1,expiresAt:'2030-01-01T00:00:00.000Z'}];
    if(f.failRequest)throw Error('synthetic lost response');
    return {data:f.data.mine[0]};
  }
  if(action==='manage'){
    if(body.action==='print'){
      if(f.hold)await new Promise(resolve=>{f.release=resolve;});
      return {data:{id:body.id,token:f.token,photo:f.photo,name:'Synthetic holder',last4:'4321',currency:'HTG',version:1,expiresAt:'2030-01-01T00:00:00.000Z',handover:'12345678'}};
    }
    if(body.action==='retire'){f.data.mine=[];return {data:{state:'retired'}};}
  }
  return {data:{}};
 }
};
f.configureCamera=async mode=>{
 await ready;
 Object.defineProperty(window,'BarcodeDetector',{configurable:true,value:mode==='native'?class{
   static async getSupportedFormats(){return ['qr_code'];}
   async detect(){return [{rawValue:f.token}];}
 }:undefined});
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{
   async getUserMedia(){
     if(mode==='deny')throw Error('synthetic denial');
     if(mode==='deferred')await new Promise(resolve=>{f.releaseCamera=resolve;});
     const frame=document.createElement('canvas');frame.width=720;frame.height=720;
     const ctx=frame.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,720,720);ctx.drawImage(f.qrImage,40,40);
     const stream=frame.captureStream(6);const track=stream.getVideoTracks()[0];
     const stop=track.stop.bind(track);track.stop=()=>{f.streamStops++;stop();};
     f.cameraTrack=track;return stream;
   }
 }});
};
if(f.initial==='holder'&&params.get('ready')==='1') f.data.mine=[{id:id(3),cardId:card.id,last4:'4321',state:'ready',version:1,stationPrint:false,expiresAt:'2030-01-01T00:00:00.000Z'}];
if(f.initial==='sales')f.data.sales=[{id:id(4),editionId:id(3),merchant:'Synthetic merchant',terminal:'counter',amountMinor:15025,currencyCode:'HTG',state:'confirm',last4:'4321',createdAt:new Date().toISOString(),mine:true}];
if(params.get('scenario')==='adjustments') {
 const base={editionId:id(3),merchant:'Synthetic merchant',terminal:'counter',amountMinor:15025,currencyCode:'HTG',last4:'4321',createdAt:new Date().toISOString(),mine:false};
 f.data.sales=[
  {...base,id:id(4),transactionId:'fixture-partial',state:'partially_refunded',totalRefundMinor:5025,externalRefundMinor:5025,merchantNetMinor:10000,disputeCreditMinor:500,disputeStatus:'resolved_customer',adjustmentCount:2,reconciliationRequired:false},
  {...base,id:id(5),transactionId:'fixture-full',state:'refunded',totalRefundMinor:15025,externalRefundMinor:15025,merchantNetMinor:0,disputeCreditMinor:0,disputeStatus:'resolved_merchant',adjustmentCount:1,reconciliationRequired:false},
  {...base,id:id(6),transactionId:'fixture-invalid',state:'reconciliation_required',reconciliationRequired:true},
 ];
}
document.documentElement.lang=f.lang;document.documentElement.dir=f.lang==='ar'?'rtl':'ltr';
createRoot(document.getElementById('root')).render(<PrintedCredit initial={f.initial} cards={[card]} />);

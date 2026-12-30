// Synthetic transport fixture; real mounted public profile dock, no network or email.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../src/locales/en.json';
import PublicProfileMessenger from '../src/components/helperProfile/chat/PublicProfileMessenger';

const helperId='00000000-0000-4000-8000-000000000001';
const sessionId='00000000-0000-4000-8000-000000000002';
const guestToken='a'.repeat(64);
window.fixture={helperId,sessionId,guestToken,historyRequests:[],posts:[],sockets:[],historyRows:[
  {id:'old',itemType:'message',authorType:'helper_human',content:'Previous fixture reply',timestamp:'2026-01-01T00:00:01Z'},
  {id:'file',itemType:'message',authorType:'helper_human',content:'',timestamp:'2026-01-01T00:00:01Z',attachments:[{filename:'synthetic.pdf',type:'application/pdf',url:'https://fixture.invalid/synthetic.pdf'}]},
]};
const f=window.fixture;
window.authUser=location.search.includes('auth=1')?{id:'00000000-0000-4000-8000-000000000003'}:null;
const businessOnly=location.search.includes('business=1');
f.bookingMode='fail';
const error=status=>Object.assign(new Error('synthetic failure'),{response:{status}});
window.api={
  async get(url,config={}){
    if(url==='/chat/sessions/guest/messages'){
      f.historyRequests.push(config.headers);
      if(f.historyFail)throw error(f.historyFail);
      return {data:structuredClone(f.historyRows)};
    }
    if(url==='/businesses/7/services')return {data:[{id:42,name:'Fixture service',is_active:true,allow_online_booking:true}]};
    if(url==='/businesses/7/services/42/slots')return {data:{slots:[{start:'2027-01-02T15:00:00Z',end:'2027-01-02T16:00:00Z'}]}};
    if(url.endsWith('/available-slots'))return {data:{hasTemplate:true,slots:[{date:'2027-01-02',start:'09:00',end:'10:00'},{date:'2027-01-02',start:'11:00',end:'12:00'}]}};
    if(url==='/config/capabilities')return {data:{capabilities:{aiSupport:{available:false}}}};
    return {data:{helperStatus:'live'}};
  },
  async post(url,body){
    f.posts.push({url,body});
    if(url.endsWith('/verify/start'))return {data:{success:true,verificationRequired:true,sessionId,helperId,businessId:null,emailMasked:'s***@example.invalid',accessCodeRequired:true,expiresInSeconds:900}};
    if(url.endsWith('/verify/resend')){
      if(f.resendFail)throw error(503);
      return {data:{success:true,sessionId,expiresInSeconds:900}};
    }
    if(url.endsWith('/guest/verify')){
      if(body.code!=='654321')throw error(400);
      return {data:{success:true,sessionId,helperId,businessId:null,guestToken,expiresInSeconds:1800,providerOnline:true}};
    }
    if(url==='/chat/sessions/guest/booking-request'||url==='/bookings'){
      await new Promise(resolve=>setTimeout(resolve,f.bookingDelay||250));
      if(f.bookingMode==='fail')throw Object.assign(error(409),{response:{status:409,data:{code:'conflict'}}});
      if(f.bookingMode==='ambiguous')return {data:{success:true}};
      const bookingId='00000000-0000-4000-8000-000000000004';
      if(url==='/chat/sessions/guest/booking-request'){
        f.historyRows.push({id:'booking-confirmed',itemType:'message',authorType:'user',content:'Confirmed server booking fixture',timestamp:new Date().toISOString(),clientMessageId:body.clientRequestId});
        return {data:{success:true,bookingId,appointmentId:'fixture-appointment',mirrorConfirmed:true}};
      }
      return {data:{success:true,data:{id:bookingId,mirrorConfirmed:true,chatMessage:{id:'registered-booking-marker',content:'Confirmed registered booking fixture',created_at:new Date().toISOString(),client_message_id:body.clientRequestId}}}};
    }
    if(url==='/messages/conversations')return {data:{id:'fixture-conversation'}};
    if(url==='/chat/profile-message')return {data:{type:'live',conversationId:'fixture-conversation',messageId:'fixture-message'}};
    throw error(404);
  },
};
function bus(){
  const handlers=new Map();
  return {on(e,fn){handlers.set(e,[...(handlers.get(e)||[]),fn]);},
    off(e,fn){handlers.set(e,(handlers.get(e)||[]).filter(h=>h!==fn));},
    fire(e,p){for(const handler of handlers.get(e)||[])handler(p);},
    clear(){handlers.clear();}};
}
window.fakeIo=(_url,options)=>{
  const events=bus();
  const s={...events,io:bus(),auth:options.auth,active:true,connected:true,
    removeAllListeners:events.clear,disconnect(){this.connected=false;this.active=false;}};
  f.sockets.push(s);
  setTimeout(()=>s.fire('connect'),10);
  return s;
};
const session={id:'fixture',destination:businessOnly?'business':'helper',status:'live',helperStatus:'live',oxsteedStatus:'offline',timeline:[]};
function App(){
  const [open,setOpen]=useState(true);
  const [destination,setDestination]=useState(session.destination);
  window.setDockOpen=setOpen;
  return <PublicProfileMessenger open={open} onOpen={()=>setOpen(true)} onClose={()=>setOpen(false)}
    session={session} helperId={businessOnly?null:helperId} businessId={businessOnly?7:null} helperName="Synthetic helper" isGuest={!window.authUser} destination={destination}
    onDestinationChange={setDestination} allowGuestContact allowLiveChat showLauncher={false}/>;
}
i18n.use(initReactI18next).init({lng:'en',fallbackLng:'en',resources:{en:{translation:en}},interpolation:{escapeValue:false}}).then(()=>{
  createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><BrowserRouter><App/></BrowserRouter></QueryClientProvider>);
});

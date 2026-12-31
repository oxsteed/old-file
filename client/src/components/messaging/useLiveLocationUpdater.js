import { useEffect, useRef } from 'react';
import api from '../../api/axios';
import { isLiveLocationActive } from './msgComposerUtils';

/** Send actual geolocation watch updates for the viewer's explicitly active shares. */
export default function useLiveLocationUpdater({ conversationId, messages, userId, onUpdated }) {
  const callback=useRef(onUpdated);
  callback.current=onUpdated;
  const shares=JSON.stringify((messages||[]).filter(m=>String(m.sender_id)===String(userId)&&isLiveLocationActive(m.metadata))
    .map(m=>({id:m.id,until:m.metadata.location.liveUntil})));
  useEffect(()=>{
    const live=JSON.parse(shares);
    if(!conversationId||!live.length||!navigator.geolocation?.watchPosition)return undefined;
    let cancelled=false, lastSent=0, busy=false, watch,expiry;
    const clear=()=>{if(!cancelled){cancelled=true;navigator.geolocation.clearWatch(watch);clearTimeout(expiry);}};
    watch=navigator.geolocation.watchPosition(async position=>{
      const now=Date.now();
      if(cancelled||busy||now-lastSent<30000||document.visibilityState!=='visible')return;
      busy=true;lastSent=now;
      try {
        let changed=false;
        for(const msg of live){
          if(cancelled||Date.parse(msg.until)<=Date.now())continue;
          try{
            await api.patch(`/messages/conversations/${conversationId}/${msg.id}/location`,{latitude:position.coords.latitude,longitude:position.coords.longitude});
            changed=true;
          }catch{/* stopped/expired or network error; next fresh fix may retry */}
        }
        if(changed&&!cancelled)callback.current?.();
      }finally{busy=false;}
    },()=>{}, {enableHighAccuracy:false,timeout:8000,maximumAge:0});
    expiry=setTimeout(clear,Math.max(0,Math.max(...live.map(m=>Date.parse(m.until)))-Date.now()));
    return clear;
  },[conversationId,shares]);
}

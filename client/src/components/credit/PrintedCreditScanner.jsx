import React,{useEffect,useRef,useState} from 'react';
import { decodeLocalFrame,decodeLocalImage,nativeQrDetector,plausibleEditionToken,SCAN_INTERVAL } from './printedQrScanner';

// The fallback is lazy-loaded only when the camera needs it or the user
// explicitly selects a local image. No image or diagnostic frame is sent
// over the network, recorded, or stored.
export default function PrintedCreditScanner({read,t,canStart}) {
  const video=useRef(null),cb=useRef(read),mounted=useRef(false),generation=useRef(0);
  const [running,setRunning]=useState(false);
  const [reading,setReading]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{cb.current=read;},[read]);
  useEffect(()=>{
    mounted.current=true;
    const hide=()=>{
      if(document.hidden){generation.current++;setRunning(false);setReading(false);setMessage('');}
    };
    document.addEventListener('visibilitychange',hide);
    return ()=>{mounted.current=false;generation.current++;document.removeEventListener('visibilitychange',hide);};
  },[]);
  useEffect(()=>{
    if(!running)return;
    let live=true,stream,timer,misses=0,detector;
    const target=video.current;
    const canvas=document.createElement('canvas');
    const stop=()=>{const current=stream;stream=null;current?.getTracks().forEach(track=>track.stop());if(target)target.srcObject=null;canvas.width=0;canvas.height=0;};
    const fail=()=>{
      stop();
      if(live){setMessage(t.cameraUnavailable);setRunning(false);}
    };
    const deliver=value=>{
      stop();
      if(!live)return;
      setRunning(false);
      if(!plausibleEditionToken(value)){setMessage(t.scanInvalid);return;}
      cb.current(value);
    };
    async function detect() {
      if(!live)return;
      let value=null;
      if(target.readyState>=2 && target.videoWidth>0) {
        if(detector) {
          try {
            const results=await detector.detect(target);
            if(!live)return;
            // The detector may be available but unable to read this frame
            // or device. Switch to the bounded software path after misses.
            value=results?.find(r=>plausibleEditionToken(r?.rawValue))?.rawValue;
            if(!value && ++misses>=5)detector=null;
          } catch {detector=null;}
        }
        if(!detector && !value) value=await decodeLocalFrame(target,{canvas});
        if(!live)return;
        if(value){deliver(value);return;}
      }
      timer=setTimeout(()=>detect().catch(fail),detector?180:SCAN_INTERVAL);
    }
    async function start(){
      if(!navigator.mediaDevices?.getUserMedia)throw Error('camera_unavailable');
      detector=await nativeQrDetector();
      if(!live)return;
      stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
        facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720},
      }});
      if(!live){stop();return;}
      target.srcObject=stream;
      await target.play();
      if(live)await detect();
    }
    start().catch(fail);
    return ()=>{live=false;clearTimeout(timer);stop();};
  },[running,t]);

  async function imageSelected(event) {
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file || reading || running || !canStart())return;
    const current=++generation.current;
    setReading(true);setMessage('');
    try {
      const token=await decodeLocalImage(file);
      if(!mounted.current||generation.current!==current||document.hidden)return;
      if(!plausibleEditionToken(token)){setMessage(t.scanInvalid);return;}
      cb.current(token);
    } catch {
      if(mounted.current&&generation.current===current)setMessage(t.scanImageFailed);
    } finally {
      if(mounted.current&&generation.current===current)setReading(false);
    }
  }
  return <div className="pc-scanner">
    {running&&<video muted playsInline autoPlay ref={video} aria-label={t.scan} data-track-private/>}
    <button type="button" disabled={reading} onClick={()=>{
      if(running){setRunning(false);return;}
      if(canStart()){setMessage('');setRunning(true);}
    }} data-track-private>{running?t.cancel:t.scan}</button>
    {running&&<p role="status">{t.scanning}</p>}
    {!running&&<label>{t.scanImage}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={reading}
      onChange={imageSelected} data-track-private/></label>}
    {!running&&<small>{t.scanImageHelp}</small>}
    {reading&&<p role="status">{t.scanning}</p>}
    {message&&<p role="alert">{message}</p>}
  </div>;
}

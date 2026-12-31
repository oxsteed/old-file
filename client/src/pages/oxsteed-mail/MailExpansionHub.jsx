import './MailExpansion.css';
import React,{lazy,Suspense,useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import SectionLoadError from '../../components/SectionLoadError';
const Station=lazy(()=>import('./MailStationDesk'));
const Assisted=lazy(()=>import('./MailAssisted'));
const Business=lazy(()=>import('./MailBusiness'));
const International=lazy(()=>import('./MailInternational'));
const Digital=lazy(()=>import('./MailDigital'));
const Carrier=lazy(()=>import('./MailInternational').then(m=>({default:m.MailInternationalCarrier})));
const DigitalStation=lazy(()=>import('./MailDigital').then(m=>{const Component=m.default;return {default:()=> <Component mode="station"/>};}));
const TABS=[['stationOps',Station],['assisted',Assisted],['business',Business],['international',International],['digital',Digital],['carrier',Carrier],['digitalStation',DigitalStation]];
const parentCapability=key=>key==='carrier'?'international':key==='digitalStation'?'digital':key;
const KEYS=['letters','express','home','community','stationOps','assisted','business','international','digital'];
export default function MailExpansionHub(){
 const {t}=useTranslation(),tr=(key)=>t('oxsteedMailCapabilities.'+key);
 const [data,setData]=useState(null),[err,setErr]=useState(false),[selected,setSelected]=useState(null);
 const request=useRef(0);
 async function load(){const n=++request.current;setErr(false);try{
   const r=await api.get('/parcels/mail/capabilities');
   if(n!==request.current)return;
   if(typeof r.data?.mailEnabled!=='boolean'||!Array.isArray(r.data?.capabilities))throw Error('Invalid capability state');
   setData(r.data);
 }catch{if(n===request.current)setErr(true);}}
 useEffect(()=>{load();return()=>{request.current++;};},[]);
 const status=key=>data?.capabilities?.find(x=>x.key===parentCapability(key))?.enabled===true;
 const selectedComponent=TABS.find(([key])=>key===selected)?.[1];
 const Selected=selectedComponent;
 return <section className="verify-card logistics-panel" aria-labelledby="mail-services-heading" data-track-private>
  <h2 id="mail-services-heading" className="logistics-section">{tr('services')}</h2>
  <p>{tr('scope')}</p>
  {err?<SectionLoadError onRetry={load}/>:!data?<p role="status">{t('common.loading')}</p>:<ul className="mail-capability-list">
    {KEYS.map(key=><li key={key}><strong>{tr('name.'+key)}</strong> <span>{status(key)?tr('active'):tr('pending')}</span></li>)}
  </ul>}
  <nav aria-label={tr('services')} className="mail-expansion-tabs">
    {TABS.map(([key])=><button type="button" className="logistics-button" key={key} aria-pressed={selected===key} onClick={()=>setSelected(selected===key?null:key)}>{tr('name.'+key)}</button>)}
  </nav>
  {selected&&!status(selected)&&<p role="status">{tr('pausedHistory')}</p>}
  {Selected&&<Suspense fallback={<p role="status">{t('common.loading')}</p>}><Selected key={selected}/></Suspense>}
 </section>;
}

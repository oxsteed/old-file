import './MailExpansion.css';
import React,{lazy,Suspense,useState} from 'react';
import {useTranslation} from 'react-i18next';
const Activation=lazy(()=>import('./MailCapabilitiesAdmin'));
const Station=lazy(()=>import('./MailStationDesk').then(m=>({default:()=> <m.default mode="admin"/>})));
const Delivery=lazy(()=>import('./MailPhysicalDelivery').then(m=>({default:m.MailDeliveryAdmin})));
const International=lazy(()=>import('./MailInternational').then(m=>({default:m.MailInternationalAdmin})));
const Digital=lazy(()=>import('./MailDigital').then(m=>({default:()=> <m.default mode="admin"/>})));
const TABS=[['activation',Activation],['station',Station],['delivery',Delivery],['international',International],['digital',Digital]];
export default function MailOperationsAdmin(){
 const {t}=useTranslation(),tr=k=>t('oxsteedMailCapabilities.'+k),[open,setOpen]=useState(false),[key,setKey]=useState('activation');
 const Selected=TABS.find(([k])=>k===key)?.[1];
 return <section className="verify-card logistics-panel" data-track-private>
  <h2>{tr('operations')}</h2><button type="button" className="lx-btn-secondary" aria-expanded={open} onClick={()=>setOpen(x=>!x)}>{tr('operations')}</button>
  {open&&<><nav className="mail-expansion-tabs" aria-label={tr('operations')}>
   {TABS.map(([k])=><button type="button" key={k} className="lx-btn-secondary" aria-pressed={key===k} onClick={()=>setKey(k)}>{tr('operationTabs.'+k)}</button>)}
  </nav><Suspense fallback={<p role="status">{t('common.loading')}</p>}>{Selected&&<Selected key={key}/>}</Suspense></>}
 </section>;
}

import React,{useEffect,useState,useRef} from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import toast from 'react-hot-toast';

export default function PreferredHelperBanner({ job, onChanged }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [now,setNow]=useState(()=>Date.now());
  const [busy,setBusy]=useState(false);
  const [recorded,setRecorded]=useState(null);
  const onChangedRef=useRef(onChanged);
  onChangedRef.current=onChanged;
  const until=job?.preferred_hold_until;
  const offerId=job?.preferred_offer_id;
  useEffect(()=>{
    setRecorded(null);
    setNow(Date.now());
    if(!until)return;
    const tick=()=>{
      const time=Date.now();setNow(time);
      if(time>=new Date(until).getTime()){clearInterval(timer);onChangedRef.current?.();}
    };
    const timer=setInterval(tick,15000);
    return()=>clearInterval(timer);
  },[offerId,until]);
  if (!job) return null;
  const holdExpiresAt=until?new Date(until).getTime():0;
  const active=holdExpiresAt>now;
  const isPreferredHelper=Boolean(user?.id && job.is_preferred_helper && active);
  const isFromPlannedNeed=Boolean(job.from_planned_need || job.planned_need_id || job.metadata?.planned_need_id);
  const hoursRemaining=Math.max(0,(holdExpiresAt-now)/3600000);
  const status=recorded||job.preferred_offer_status;
  async function decide(decision){
    if(busy||!offerId||Date.now()>=holdExpiresAt||status!=='pending')return;
    if(decision==='decline'&&!window.confirm(t('helperOffers.confirmDecline')))return;
    setBusy(true);
    try {
      await api.post(`/planned-needs/${offerId}/helper/${decision}`,{jobId:job.id});
      setRecorded(decision==='accept'?'accepted':'declined');
      toast.success(t(decision==='accept'?'preferredHelper.availabilityConfirmed':'helperOffers.declined'));
      onChangedRef.current?.();
    } catch {
      toast.error(t(decision==='accept'?'helperOffers.failedAccept':'helperOffers.failedDecline'));
      onChangedRef.current?.();
    } finally {setBusy(false);}
  }

  if (!isFromPlannedNeed && !isPreferredHelper) return null;

  return (
    <div style={{
      background: isPreferredHelper ? '#eef6ff' : '#f0fdf4',
      border: `1px solid ${isPreferredHelper ? '#bfdbfe' : '#bbf7d0'}`,
      borderRadius: '8px',
      padding: '12px 16px',
      marginBottom: '16px',
      fontSize: '14px',
    }}>
      {isPreferredHelper ? (
        <>
          <strong style={{ color: '#1d4ed8' }}>{t('preferredHelper.preferredTitle')}</strong>
          <p style={{ margin: '4px 0 0', color: '#374151' }}>
            {t('preferredHelper.preferredDesc')}
            {status==='pending' && hoursRemaining > 0 && (
              <> {t('preferredHelper.hoursRemaining', { hours: Math.round(hoursRemaining) })}</>
            )}
          </p>
          {status==='pending' && offerId && <div>
            <button type="button" onClick={()=>decide('accept')} disabled={busy} data-track="ui.2448a17c0c.1">{t('helperOffers.accept')}</button>
            <button type="button" onClick={()=>decide('decline')} disabled={busy} data-track="ui.2448a17c0c.2">{t('helperOffers.decline')}</button>
          </div>}
          {status==='accepted' && <p>{t('preferredHelper.availabilityConfirmed')}</p>}
        </>
      ) : (
        <>
          <strong style={{ color: '#15803d' }}>{t('preferredHelper.plannedNeedTitle')}</strong>
          <p style={{ margin: '4px 0 0', color: '#374151' }}>
            {t(active ? 'preferredHelper.reservedTemporarily' : 'preferredHelper.plannedNeedDesc')}
          </p>
        </>
      )}
    </div>
  );
}

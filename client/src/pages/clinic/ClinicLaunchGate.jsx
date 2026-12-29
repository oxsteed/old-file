import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import PageShell from '../../components/PageShell';
import api from '../../api/axios';
import { readSessionStorage } from '../../utils/sessionStorage';
import './ClinicWorkspace.css';
import { enterClinicPrivacy } from '../../utils/clinicPrivacy.mjs';

// A direct clinic deep link is still subject to this server-backed gate.
// No child page or clinical read mounts until the explicit server response.
export default function ClinicLaunchGate({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  const restricted=Boolean(user?.practice_world_id || user?.practice_persona || user?.isImpersonated
    || readSessionStorage('oxs:impersonation_token'));
  return <ClinicLaunchProbe key={JSON.stringify([user?.id,user?.role,restricted,location.pathname])}
    viewerId={restricted?null:user?.id}>{children}</ClinicLaunchProbe>;
}
function ClinicLaunchProbe({ viewerId, children }) {
  const { t } = useTranslation();
  const [state,setState] = useState('loading');
  const [attempt,setAttempt] = useState(0);
  useEffect(()=>{
    let alive=true;
    enterClinicPrivacy().then(()=>alive && viewerId ? api.get('/clinic/availability') : null)
      .then(result=>{if(alive)setState(result?.data?.available===true && result?.data?.provisioningAvailable===false ? 'available':'unavailable');})
      .catch(()=>{if(alive)setState('unavailable');});
    return ()=>{alive=false;};
  },[viewerId,attempt]);
  if(state==='available')return children;
  return <PageShell>
    <section className="clinic-home ox-density-operator" data-track-private>
      <h1>{t('clinic.launch.title')}</h1>
      {state==='loading'?<p className="clinic-muted" role="status">{t('clinic.loading')}</p>:
        <>
          <p className="clinic-muted" role="status">{t('clinic.launch.unavailable')}</p>
          <div className="clinic-actions">
            <button type="button" className="clinic-btn" onClick={()=>{setState('loading');setAttempt(n=>n+1);}}>
              {t('common.retry')}
            </button>
            <Link to="/dashboard" className="clinic-btn clinic-btn--quiet">{t('clinic.back')}</Link>
          </div>
        </>}
    </section>
  </PageShell>;
}

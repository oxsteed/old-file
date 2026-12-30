import { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { useSupportRead, requireCaseThread } from './useSupportRead';
import SupportCaseThread from './SupportCaseThread';
import { SUPPORT_DESTINATIONS } from '../../shared/supportDestinations';
import SectionLoadError from '../SectionLoadError';

export default function SupportCasePageBody({caseId,token,scope,guest=false}) {
  const {t}=useTranslation();
  const path=guest?`/support/guest/cases/${encodeURIComponent(caseId)}`:`/support/my-cases/${encodeURIComponent(caseId)}`;
  const read=useCallback(async()=>{
    const {data}=await api.get(path,guest?{params:{t:token}}:undefined);
    return requireCaseThread(data,caseId);
  },[path,guest,token,caseId]);
  const {status,data,load,current,replace}=useSupportRead(scope,read,!guest||Boolean(token));
  const adapter=useMemo(()=>{
    const post=async (action,body)=>{
      if(!current()||status!=='ready')throw new Error('Case unavailable');
      const response=await api.post(path+'/'+action,guest?{...body,token}:body);
      if(!current())throw new Error('Case scope changed');
      return response.data;
    };
    const change=async action=>{
      const result=await post(action,guest?{}:undefined);
      if(!result?.case||String(result.case.id)!==String(caseId))throw new Error('Invalid case response');
      replace({...data,caseData:result.case});
      return result.case;
    };
    return {
      reply:async(content,clientMessageId)=>{
        try { await post('reply',{content,clientMessageId}); } catch (error) {
          if (error?.response?.status === 409 && current()) await load();
          throw error;
        }
        // Server accepted this reply. Refresh current canonical thread;
        // failed refresh is a separate named read, not a failed send.
        if(current())await load();
      },
      reopen:()=>change('reopen'),resolve:()=>change('resolve'),
    };
  },[path,guest,token,status,data,caseId,load,current,replace]);
  const invalid=status==='not_found'||guest&&!token;
  return <main className="ox-account-container ox-support-body ox-support-detail">
    {!guest&&<Link to={SUPPORT_DESTINATIONS.myCases} className="ox-account-action ox-account-action--tertiary" data-track-private>{t('support.hub.backToCases')}</Link>}
    {status==='loading'&&<p role="status" aria-busy="true" className="ox-account-state">{t('support.hub.casesLoading')}</p>}
    {invalid&&<div className="ox-account-state"><p>{t(guest?'support.hub.guestLinkInvalid':'support.hub.caseNotFound')}</p><Link to={guest?SUPPORT_DESTINATIONS.hub:SUPPORT_DESTINATIONS.myCases} className="ox-account-action ox-account-action--primary" data-track-private>{t(guest?'support.hub.newCase':'support.hub.myCases')}</Link></div>}
    {status==='error'&&<SectionLoadError onRetry={load}/>}
    {status==='ready'&&data&&<SupportCaseThread caseData={data.caseData} messages={data.messages} adapter={adapter} onCaseChange={caseData=>replace({...data,caseData})}/>}
  </main>;
}

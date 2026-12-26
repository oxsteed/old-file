import LogisticsStatusPill from './LogisticsStatusPill';
import React, { useCallback, useEffect, useRef,useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useTranslation } from 'react-i18next';
import { getCampaign } from '../../api/logistics';
import '../../styles/logistics/CampaignExperience.css';
import {campaignProgress} from './campaignPresentation';
import LogisticsModal, { LogisticsModalLoading, LogisticsModalError } from './LogisticsModal';


/**
 * Campaign preview modal. Fetches the full campaign record and renders a
 * summary; "Open full page" navigates to /logistics/campaigns/:id where the
 * CampaignDetailPage renders the complete view. Direct URLs are untouched.
 */
export default function CampaignPreview({ id, open, onClose }) {
  const { t } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const [campaign, setCampaign] = useState(null);
  const [loading, setLoading] = useState(true);
  const {user}=useAuth();
  const sequenceRef=useRef(0);
  const scope=JSON.stringify([user?.id,id]);
  const [loadedScope,setLoadedScope]=useState(null);
  const [error, setError] = useState(null);

  const load=useCallback(async()=>{
    if(!id||!open)return;
    const sequence=++sequenceRef.current;
    setLoading(true);setError(null);setCampaign(null);
    try{
      const r=await getCampaign(id);
      if(sequence!==sequenceRef.current)return;
      if(r?.data&&String(r.data.id)!==String(id))throw new Error('Wrong record scope');
      setCampaign(r?.data||null);setLoadedScope(scope);
    }catch(err){if(sequence===sequenceRef.current){setError(t('logistics.modal.loadError'));setLoadedScope(scope);}}
    finally{if(sequence===sequenceRef.current)setLoading(false);}
  },[id,open,scope,t]);
  useEffect(()=>{if(open)load();return()=>{sequenceRef.current++;};},[open,load]);
  const ready=loadedScope===scope&&!loading&&!error;

  const moqPct=campaignProgress(campaign);

  const shareCampaign = async () => {
    if (!campaign?.id || typeof window === 'undefined') return;
    const url = new URL(`/logistics/campaigns/${campaign.id}`, window.location.origin).toString();
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title: campaign.title, url });
    } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
    }
  };

  return (
    <LogisticsModal
      open={open}
      onClose={onClose}
      title={(ready&&campaign?.title) || tx('logistics.modal.campaignPreviewTitle', 'Campaign preview')}
      fullPageHref={id ? `/logistics/campaigns/${id}` : null}
    >
      {(loading||loadedScope!==scope) && <LogisticsModalLoading />}
      {!loading && loadedScope===scope && error && <LogisticsModalError message={error} onRetry={load} />}
      {ready && !campaign && (
        <LogisticsModalError message={tx('logistics.modal.notFound', 'This item could not be found.')} />
      )}
      {ready && campaign && (
        <div className="lxm-summary">
          <button type="button" className="lx-btn-ghost" onClick={() => shareCampaign().catch(() => {})} data-track="ui.95ead84c94.1">
            {tx('logistics.modal.share', 'Share')}
          </button>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.campaign.lane', 'Lane')}</span>
            <span className="lxm-summary-value">
              {[campaign.origin_country, campaign.destination_country].filter(Boolean).join(' → ') || campaign.lane_name || '—'}
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.campaign.status', 'Status')}</span>
            <span className="lxm-summary-value">
              <LogisticsStatusPill status={campaign.status} />
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.campaign.participants', 'Participants')}</span>
            <span className="lxm-summary-value">{campaign.participant_count ?? '—'}</span>
          </div>
          <div>
            <div className="lxm-summary-row">
              <span className="lxm-summary-label">{tx('logistics.modal.campaign.moqProgress', 'MOQ progress')}</span>
              <span className="lxm-summary-value">{moqPct===null?'—':moqPct+'%'}</span>
            </div>
            {moqPct!==null&&<div className="lxm-moq-bar-wrap" role="progressbar" aria-valuenow={moqPct} aria-valuemin={0} aria-valuemax={100}>
              <div className="lxm-moq-bar" style={{ width: `${moqPct}%` }} />
            </div>}
            <div style={{ fontSize: '.8rem', color: 'var(--color-text-muted)', marginTop: '.35rem' }}>
              {tx('logistics.modal.campaign.committedUnits', 'Committed')}: {campaign.current_committed_qty ?? '—'}
              {' · '}
              {tx('logistics.modal.campaign.targetUnits', 'Target')}: {campaign.target_moq ?? '—'}
            </div>
          </div>
        </div>
      )}
    </LogisticsModal>
  );
}

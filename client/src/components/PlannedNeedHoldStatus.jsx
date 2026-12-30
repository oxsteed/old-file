import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../api/axios';

export default function PlannedNeedHoldStatus({ need, onUpdate }) {
  const { t } = useTranslation();
  const [hoursLeft, setHoursLeft] = useState(null);
  const [busy, setBusy] = useState(false);

  // Countdown timer
  useEffect(() => {
    if (!['pending','accepted'].includes(need.preferred_helper_status) || !need.preferred_hold_until) {setHoursLeft(null);return;}
    const calc = () => {
      const expires = new Date(need.preferred_hold_until);
      const h = Math.max(0, (expires - new Date()) / (1000 * 60 * 60));
      setHoursLeft(Math.round(h * 10) / 10);
    };
    calc();
    const iv = setInterval(calc, 60000);
    return () => clearInterval(iv);
  }, [need]);

  const handleBroadcast = async () => {
    if (!window.confirm(t('preferredHelper.confirmBroadcast'))) return;
    setBusy(true);
    try {
      await api.post(`/planned-needs/${need.id}/broadcast`);
      onUpdate?.();
    } catch (err) {
      toast.error(err.response?.data?.error || t('common.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginTop: '8px' }}>
      {/* Hold countdown */}
      {['pending','accepted'].includes(need.preferred_helper_status) && hoursLeft !== null && hoursLeft > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: '8px',
          padding: '8px 12px', background: '#fefce8',
          border: '1px solid #fde68a', borderRadius: '6px',
          fontSize: '13px', marginBottom: '8px',
        }}>
          <span>
            {need.preferred_helper_status==='accepted' ? t('preferredHelper.customerAvailabilityConfirmed') : t('preferredHelper.holdWaiting', {
              name: need.preferred_helper_display_name || need.preferred_helper_first_name || 'helper',
              hours: Math.round(hoursLeft),
            })}
          </span>
          <button
            onClick={handleBroadcast}
            disabled={busy}
            style={{
              marginLeft: 'auto', background: '#dc2626', color: 'white',
              border: 'none', borderRadius: '4px', padding: '4px 10px',
              cursor: 'pointer', fontSize: '12px', fontWeight: 600,
            }} data-track="ui.98e0c33e91.1"
          >{busy ? '...' : t('preferredHelper.broadcastNow')}</button>
        </div>
      )}

      {/* G1-D4: no fund form here. This component only mounts for published
          needs, and addToFund rejects published needs server-side, so an
          inline fund form could never succeed (and it posted without an
          Idempotency-Key). Funding stays on the main fund dialog, which
          only opens for active needs. The held total still shows on the
          need card meter. */}
    </div>
  );
}

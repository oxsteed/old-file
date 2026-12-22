// My schedule — portal schedule/pay checkpoint (D-2334). The schedule
// contract: the employee's own published shifts with store, role,
// expected hours, changed-after-publish evidence, and acknowledgement.
// Server truth only: drafts and other employees' shifts never arrive.
// Acknowledging records that these exact terms were seen; a later
// manager edit re-opens it (changed_since_acknowledgement) and never
// hides the shift or blocks clock-in.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { acknowledgeMyShift, getMySchedule } from '../../api/restaurants';
import { apiErrorMessage, formatMinorUnits } from './foodShared';
import { formatPortalDay } from './RestaurantEmployeePortalShared';

const ACK_LABEL_KEYS = {
  acknowledged: 'food.employeePortal.schedule.acknowledged',
  needs_acknowledgement: 'food.employeePortal.schedule.needsAcknowledgement',
  changed_since_acknowledgement: 'food.employeePortal.schedule.changedSinceAcknowledgement',
};

export default function RestaurantMySchedulePanel({ restaurant }) {
  const { t, i18n } = useTranslation();
  const restaurantId = restaurant?.id;
  const [shifts, setShifts] = useState(null);
  const [error, setError] = useState('');
  const [ackError, setAckError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setError('');
    try {
      setShifts(await getMySchedule(restaurantId));
    } catch (err) {
      setError(apiErrorMessage(err, t('food.employeePortal.shared.loadError')));
    }
  }, [restaurantId, t]);

  useEffect(() => { load(); }, [load]);

  const acknowledge = async (shiftId) => {
    setBusyId(shiftId);
    setAckError('');
    try {
      const ack = await acknowledgeMyShift(restaurantId, shiftId);
      setShifts((rows) => (rows || []).map((row) => (row.id === shiftId
        ? { ...row, acknowledgement_state: ack.acknowledgement_state, acknowledged_at: ack.acknowledged_at, version_number: ack.version_number ?? row.version_number }
        : row)));
    } catch (err) {
      setAckError(apiErrorMessage(err, t('food.employeePortal.schedule.acknowledgeError')));
    } finally {
      setBusyId(null);
    }
  };

  const hours = (value) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(Number(value) || 0);
  const visible = showAll ? (shifts || []) : (shifts || []).slice(0, 14);

  return (
    <div className="ep-panel">
      <section className="ep-section">
        <h2>{t('food.employeePortal.schedule.title')}{shifts ? ` (${shifts.length})` : ''}</h2>
        <p className="ep-note">{t('food.employeePortal.schedule.intro')}</p>
        {ackError && <p className="ep-empty" role="alert">{ackError}</p>}
        {shifts == null && !error ? (
          <p className="ep-empty">{t('food.common.loading')}</p>
        ) : error ? (
          <p className="ep-empty" role="alert">
            {error}{' '}
            <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={load}>
              {t('food.common.retry')}
            </button>
          </p>
        ) : shifts.length === 0 ? (
          <p className="ep-empty">{t('food.employeePortal.schedule.noShifts')}</p>
        ) : (
          <ul className="ep-list">
            {visible.map((shift) => (
              <li key={shift.id} className="ep-list-row">
                <span>
                  {formatPortalDay(shift.shift_date, i18n.language)}
                  {' · '}
                  <bdi dir="ltr">{shift.start_time}–{shift.end_time}</bdi>
                  {shift.timezone ? <> · <bdi>{shift.timezone}</bdi></> : null}
                  {shift.location_name ? <> · {shift.location_name}</> : null}
                  {shift.role_label ? <> · {shift.role_label}</> : null}
                  {' · '}
                  {t('food.employeePortal.schedule.expectedHours', { hours: hours(shift.expected_hours) })}
                </span>
                {shift.version_number != null && (
                  <span className="ep-status">
                    {t('food.employeePortal.schedule.version', { version: shift.version_number })}
                    {shift.hourly_wage_cents != null
                      ? ` · ${t('food.employeePortal.schedule.versionRate', { rate: formatMinorUnits(shift.hourly_wage_cents, shift.currency_code || restaurant?.currency_code || 'USD', i18n.language) })}`
                      : ''}
                    {shift.jurisdiction_code
                      ? ` · ${t('food.employeePortal.schedule.versionRules', { code: shift.jurisdiction_code })}`
                      : ''}
                  </span>
                )}
                {shift.changed_after_publish && (
                  <span className="ep-status">{t('food.employeePortal.schedule.changedAfterPublish')}</span>
                )}
                {shift.premium_due && (
                  <span className="ep-status">{t('food.employeePortal.schedule.premiumDue')}</span>
                )}
                <span className={`ep-status ep-status-${shift.acknowledgement_state}`}>
                  {t(ACK_LABEL_KEYS[shift.acknowledgement_state] || ACK_LABEL_KEYS.needs_acknowledgement)}
                </span>
                {shift.acknowledgement_state !== 'acknowledged' && (
                  <button
                    type="button"
                    className="fd-btn fd-btn-secondary fd-btn-sm"
                    disabled={busyId === shift.id}
                    onClick={() => acknowledge(shift.id)}
                  >
                    {t('food.employeePortal.schedule.acknowledge')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {(shifts || []).length > 14 && (
          <div>
            <button
              type="button"
              className="fd-btn fd-btn-sm fd-btn-secondary"
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll
                ? t('food.employeePortal.shared.showFewer')
                : t('food.employeePortal.shared.showAll', { count: shifts.length })}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

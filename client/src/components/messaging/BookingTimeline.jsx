import { useTranslation } from 'react-i18next';
import { BOOKING_STAGES } from './msgMoneyHelpers';

/**
 * Slice E (item 42): booking timeline strip. Steps: Quoted, Accepted,
 * Scheduled, In progress, Completed. The current step is highlighted;
 * earlier steps are marked done. Renders nothing when there is no booking
 * context yet (stage is null).
 */
export default function BookingTimeline({ stage, compact = false }) {
  const { t } = useTranslation();
  if (!stage || !BOOKING_STAGES.includes(stage)) return null;
  const currentIndex = BOOKING_STAGES.indexOf(stage);
  return (
    <ol
      className={`msg-money-timeline${compact ? ' msg-money-timeline--compact' : ''}`}
      aria-label={t('msgMoney.timeline.label')}
    >
      {BOOKING_STAGES.map((step, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming';
        return (
          <li
            key={step}
            className={`msg-money-timeline-step is-${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="msg-money-timeline-dot" aria-hidden />
            <span className="msg-money-timeline-name">{t(`msgMoney.timeline.${step}`)}</span>
          </li>
        );
      })}
    </ol>
  );
}

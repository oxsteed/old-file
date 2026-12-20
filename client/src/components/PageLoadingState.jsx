import { useTranslation } from 'react-i18next';
import OxsteedAnimatedLogo from './OxsteedAnimatedLogo';
import './PageLoadingState.css';

// D-2393 (logo/loading long-term program): a route-level wait has unknown
// layout and duration, so it shows the animated OxSteed mark (pulse variant,
// splash/unknown waits only) instead of a generic spinner. Surfaces whose
// layout is known keep their skeletons. The mark is inline SVG/CSS, so the
// 254KB loading GIF deleted in the 2026-11-13 cost audit stays deleted, and
// prefers-reduced-motion renders the still logo (see OxsteedAnimatedLogo.css).
export default function PageLoadingState() {
  const { t } = useTranslation('common');
  return (
    <div className="ox-loading-state" role="status" aria-live="polite">
      <OxsteedAnimatedLogo size={72} variant="pulse" />
      <p>{t('actions.loading')}</p>
    </div>
  );
}

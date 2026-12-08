import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { joinTeamLoginHref, requestJoinTeamDialog, stashJoinTeamAfterLogin } from '../utils/joinTeam';

/**
 * "Join a team with a code" button for Careers empty states (D-1686).
 * Signed in: opens the same Vortex redeem dialog the footer button opens.
 * Signed out: sign-in first (returning here), then the dialog reopens
 * after login. Renders nothing new on its own: use it inside an empty
 * state, e.g. `<JoinTeamButton />` next to the reset-filters action.
 * Reuses the `footer.joinTeamWithCode` string and the already-registered
 * `ui.footer.vortex_redeem` track key, so no locale or growth-registry
 * work is needed. Pass a different registered `trackKey` only if the
 * growth element registry already carries it.
 * NOTE: `data-track` here is deliberately dynamic (`{trackKey}`). The
 * growth instrumentation script skips elements that already carry a
 * `data-track` attribute (see growthInstrumentation.mjs), so a regen
 * will not add a second literal key to this button. The key itself stays
 * registered through the literal on the footer button.
 */
export default function JoinTeamButton({ className = 'ox-careers-btn', trackKey = 'ui.footer.vortex_redeem' }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const onClick = () => {
    if (user) {
      requestJoinTeamDialog();
      return;
    }
    stashJoinTeamAfterLogin();
    navigate(joinTeamLoginHref(location.pathname + location.search));
  };

  return (
    <button type="button" className={className} onClick={onClick} data-track={trackKey}>
      {t('footer.joinTeamWithCode')}
    </button>
  );
}

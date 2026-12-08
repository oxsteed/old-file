// Shared "Join a team with a code" trigger (Careers slice F, D-1686).
//
// The Vortex redeem dialog lives in Footer.jsx as local state; there is no
// route or page for it. Any Careers empty state opens the SAME dialog by
// dispatching JOIN_TEAM_OPEN_EVENT on window, which Footer listens for.
// Signed-out visitors go to sign-in first and the dialog reopens after
// login via a session flag, mirroring the existing pending-vortex-token
// resume in Footer.jsx. The signed-out leg follows the same
// `/login?next=<return>` pattern the Careers apply flow uses
// (CareerOpeningPage ApplyPanel, CareersPage save-search link).
//
// Usage (slices A/B): import JoinTeamButton from
// '../components/JoinTeamButton' and render <JoinTeamButton /> in the empty
// state. No new route, no new page, no new locale strings: the button reuses
// `footer.joinTeamWithCode` and the already-registered
// `ui.footer.vortex_redeem` track key.

export const JOIN_TEAM_OPEN_EVENT = 'oxsteed:open-join-team';
export const JOIN_TEAM_PENDING_KEY = 'oxs:openJoinTeam';

/** Open the footer Vortex redeem dialog from anywhere on the site. */
export function requestJoinTeamDialog(eventTarget = globalThis) {
  eventTarget.dispatchEvent(new CustomEvent(JOIN_TEAM_OPEN_EVENT));
}

/** Remember to open the dialog once the visitor signs in. */
export function stashJoinTeamAfterLogin(storage = sessionStorage) {
  try {
    storage.setItem(JOIN_TEAM_PENDING_KEY, '1');
  } catch {
    /* storage unavailable: the visitor signs in and taps the button again */
  }
}

/** True once when a stashed post-login open was pending; clears the flag. */
export function consumeJoinTeamAfterLogin(storage = sessionStorage) {
  try {
    if (storage.getItem(JOIN_TEAM_PENDING_KEY)) {
      storage.removeItem(JOIN_TEAM_PENDING_KEY);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

/** Sign-in URL that returns the visitor to where they tapped the button. */
export function joinTeamLoginHref(returnTo) {
  return `/login?next=${encodeURIComponent(returnTo)}`;
}

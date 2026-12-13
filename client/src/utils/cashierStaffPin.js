// Cashier PIN prompt retry (D-2094). The cashier doors that name a
// person (shift open/close, reconciliation annotation, period
// close, export) refuse with 401 credit_kiosk_staff_session_required
// when the staff session is missing or expired. Before this, the
// reconciliation writes dead-ended on a generic error with the
// stale session still in place, so retrying could never succeed.
// Now the action prompts for the staff PIN once and retries once
// with the fresh session token. The PIN itself is never stored or
// logged here; only the session token the server returns is kept,
// through the existing kiosk staff-session storage.

export function staffSessionErrorCode(err) {
  return err?.response?.data?.error?.code || err?.response?.data?.code || null;
}

export function isStaffSessionRequired(err) {
  return err?.response?.status === 401
    && staffSessionErrorCode(err) === 'credit_kiosk_staff_session_required';
}

/**
 * Run `run(token)`; on a staff-session 401, ask `promptForToken()`
 * for a fresh session token (the PIN prompt) and retry exactly
 * once. A cancelled prompt (null token) rethrows the original 401
 * so the caller shows its normal error and keeps the user's input.
 * Any other error, and a second 401, propagates without looping.
 */
export async function withStaffPinRetry(run, promptForToken, initialToken) {
  try {
    return await run(initialToken);
  } catch (err) {
    if (!isStaffSessionRequired(err)) throw err;
    const token = await promptForToken();
    if (!token) throw err;
    return run(token);
  }
}

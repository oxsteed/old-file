// The server binds each single-use challenge to the actor and action type.
import { getCsrfToken } from '../../api/csrfToken';
import { requestStepUpCode } from '../../components/stepup/stepUpPrompt';

// Pentest fix: this helper posts through the caller's raw axios instance,
// which bypasses the shared instance's CSRF interceptor, so it must
// attach the token itself for cookie sessions.
function csrfHeaders() {
  const token = getCsrfToken();
  return token ? { 'X-CSRF-Token': token } : {};
}

export async function collectAdminActionStepup(api, endpoint, t, body = {}) {
  const { data } = await api.post(endpoint, body, { headers: csrfHeaders() });
  const code = await requestStepUpCode({ body: t('adminOpsAudit.stepupPrompt') });
  if (!code?.trim()) throw new Error(t('adminOpsAudit.stepupRequired'));
  return { stepupChallengeId: data.challenge.id, stepupCode: code.trim() };
}

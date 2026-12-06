import { useState } from 'react';
import { completeProvisioningIntake } from '../../api/signupProvisioning';

// Group 19 second half, item 951 (D-1391): the applicant completes the
// structured intake on their own pending provisioning request.
// Signup-created rows start with no intake, so without this the reviewer
// decides on kind/intent alone. Every field is optional; the environment
// is the applicant's declaration, and the approved environment is
// recorded later in the scope manifest (957).
const NS = 'common';

export default function ProvisioningIntakeForm({ t, request, onSaved }) {
  const [useCase, setUseCase] = useState(request.useCase || '');
  const [targetSystem, setTargetSystem] = useState(request.targetSystem || '');
  const [dataAccessed, setDataAccessed] = useState(request.dataAccessed || '');
  const [justification, setJustification] = useState(request.justification || '');
  const [capabilitySummary, setCapabilitySummary] = useState(request.capabilitySummary || '');
  const [environment, setEnvironment] = useState(request.environment || '');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = `prov-intake-${request.id}`;

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setFailed(false);
    try {
      await completeProvisioningIntake(request.id, {
        useCase: useCase.trim() || null,
        targetSystem: targetSystem.trim() || null,
        dataAccessed: dataAccessed.trim() || null,
        justification: justification.trim() || null,
        capabilitySummary: capabilitySummary.trim() || null,
        ...(environment ? { environment } : {}),
      });
      setSaved(true);
      if (onSaved) onSaved();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold text-content">{t('progressiveAccess.provisioning.intake.title', { ns: NS })}</p>
      <p className="text-xs text-muted">{t('progressiveAccess.provisioning.intake.help', { ns: NS })}</p>
      <label className="block text-sm text-content" htmlFor={`${id}-use-case`}>
        {t('progressiveAccess.provisioning.intake.useCase', { ns: NS })}
        <textarea
          id={`${id}-use-case`}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-content"
          rows={2}
          maxLength={2000}
          value={useCase}
          onChange={(e) => setUseCase(e.target.value)}
          placeholder={t('progressiveAccess.provisioning.intake.useCasePlaceholder', { ns: NS })}
        />
      </label>
      <label className="block text-sm text-content" htmlFor={`${id}-target-system`}>
        {t('progressiveAccess.provisioning.intake.targetSystem', { ns: NS })}
        <input
          id={`${id}-target-system`}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-content"
          maxLength={200}
          value={targetSystem}
          onChange={(e) => setTargetSystem(e.target.value)}
          placeholder={t('progressiveAccess.provisioning.intake.targetSystemPlaceholder', { ns: NS })}
        />
      </label>
      <label className="block text-sm text-content" htmlFor={`${id}-data-accessed`}>
        {t('progressiveAccess.provisioning.intake.dataAccessed', { ns: NS })}
        <textarea
          id={`${id}-data-accessed`}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-content"
          rows={2}
          maxLength={2000}
          value={dataAccessed}
          onChange={(e) => setDataAccessed(e.target.value)}
          placeholder={t('progressiveAccess.provisioning.intake.dataAccessedPlaceholder', { ns: NS })}
        />
      </label>
      <label className="block text-sm text-content" htmlFor={`${id}-justification`}>
        {t('progressiveAccess.provisioning.intake.justification', { ns: NS })}
        <textarea
          id={`${id}-justification`}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-content"
          rows={2}
          maxLength={2000}
          value={justification}
          onChange={(e) => setJustification(e.target.value)}
          placeholder={t('progressiveAccess.provisioning.intake.justificationPlaceholder', { ns: NS })}
        />
      </label>
      <label className="block text-sm text-content" htmlFor={`${id}-capability-summary`}>
        {t('progressiveAccess.provisioning.intake.capabilitySummary', { ns: NS })}
        <textarea
          id={`${id}-capability-summary`}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-content"
          rows={2}
          maxLength={2000}
          value={capabilitySummary}
          onChange={(e) => setCapabilitySummary(e.target.value)}
          placeholder={t('progressiveAccess.provisioning.intake.capabilitySummaryPlaceholder', { ns: NS })}
        />
      </label>
      <label className="block text-sm text-content" htmlFor={`${id}-environment`}>
        {t('progressiveAccess.provisioning.intake.environment', { ns: NS })}
        <select
          id={`${id}-environment`}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-content"
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
        >
          <option value="">{t('progressiveAccess.provisioning.intake.environmentUndeclared', { ns: NS })}</option>
          <option value="test">{t('progressiveAccess.provisioning.intake.environmentTest', { ns: NS })}</option>
          <option value="production">{t('progressiveAccess.provisioning.intake.environmentProduction', { ns: NS })}</option>
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-solid hover:opacity-90 disabled:opacity-50"
          data-track="ui.access.applications.provisioning_intake_save"
        >
          {t('progressiveAccess.provisioning.intake.save', { ns: NS })}
        </button>
        {saved && <p className="text-xs text-content" role="status">{t('progressiveAccess.provisioning.intake.saved', { ns: NS })}</p>}
        {failed && <p className="text-xs text-content" role="alert">{t('progressiveAccess.errors.generic', { ns: NS })}</p>}
      </div>
    </div>
  );
}

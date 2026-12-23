import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  createContinuityPlan,
  createContinuityTrustRecord,
  deleteContinuityPlan,
  deleteContinuityTrustRecord,
  updateContinuityIntakeRequest,
  updateContinuityOperationsSettings,
  updateContinuityPlan,
  updateContinuityTrustRecord,
} from '../../api/continuityOperations';
import { formatMoney } from '../../lib/format';

const EMPTY_SETTINGS = {
  response_promise_hours: 12,
  intake_label: '',
  follow_up_window_days: 14,
  next_session_window_days: 14,
  preferred_contact_channel: 'message',
  intake_focuses: '',
  trust_artifacts: '',
  plan_focuses: '',
  progress_prompts: '',
  consent_requirements: '',
  guardian_policy: '',
  prep_expectations: '',
  continuity_pitch: '',
  emergency_contact_phone: '',
};

const EMPTY_PLAN = {
  plan_name: '',
  plan_type: 'membership',
  target_templates: 'wellness_therapy',
  description: '',
  price_cents: '',
  session_count: '',
  cadence_label: '',
  focus_areas: '',
  active: true,
};

const EMPTY_TRUST = {
  record_type: '',
  title: '',
  issuer: '',
  status: 'active',
  expires_on: '',
  document_url: '',
  notes: '',
};

function parseCommaList(value) {
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

function Card({ label, value, hint }) {
  return (
    <div className="rounded-3xl border border-line-gray-800 bg-surf-gray-950/70 p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{label}</p>
      <p className="mt-2 text-3xl font-semibold text-fg-white">{value}</p>
      {hint ? <p className="mt-1 text-sm text-fg-gray-muted">{hint}</p> : null}
    </div>
  );
}

function Section({ title, subtitle, actions, children }) {
  return (
    <section className="rounded-3xl border border-line-gray-800 bg-surf-gray-900/95 px-6 py-5 shadow-[0_12px_48px_rgba(0,0,0,0.18)]">
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h3 className="text-lg font-semibold text-fg-white">{title}</h3>
          {subtitle ? <p className="mt-1 text-sm leading-6 text-fg-gray-muted">{subtitle}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Input({ label, wide = false, children }) {
  return (
    <label className={`${wide ? 'md:col-span-2' : ''} block`}>
      <span className="mb-1.5 block text-sm font-medium text-fg-gray-strong">{label}</span>
      {children}
    </label>
  );
}

function TextInput(props) {
  return <input {...props} className={`w-full rounded-2xl border border-line-gray-700 bg-surf-gray-950 px-3 py-2.5 text-sm text-fg-white outline-none placeholder:text-fg-gray-muted ${props.className || ''}`} />;
}

function TextArea(props) {
  return <textarea {...props} className={`w-full rounded-2xl border border-line-gray-700 bg-surf-gray-950 px-3 py-2.5 text-sm text-fg-white outline-none placeholder:text-fg-gray-muted ${props.className || ''}`} />;
}

function Select(props) {
  return <select {...props} className={`w-full rounded-2xl border border-line-gray-700 bg-surf-gray-950 px-3 py-2.5 text-sm text-fg-white outline-none ${props.className || ''}`} />;
}

export default function ContinuityOperationsTab({ businessId, workspace, currency = 'USD', onRefresh, onJumpTab }) {
  const { t } = useTranslation();
  const copy = (key, options) => t(`businessHub.continuityOps.${key}`, options);
  const settings = workspace?.settings || {};
  const intakeRequests = workspace?.intakeRequests || [];
  const plans = workspace?.plans || [];
  const trustRecords = workspace?.trustRecords || [];
  const metrics = workspace?.metrics || {};
  const upcomingAppointments = workspace?.upcomingAppointments || [];

  const [settingsForm, setSettingsForm] = useState(EMPTY_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [planForm, setPlanForm] = useState(EMPTY_PLAN);
  const [editingPlanId, setEditingPlanId] = useState(null);
  const [trustForm, setTrustForm] = useState(EMPTY_TRUST);
  const [editingTrustId, setEditingTrustId] = useState(null);

  useEffect(() => {
    setSettingsForm({
      ...EMPTY_SETTINGS,
      ...settings,
      intake_label: settings.intake_label || copy('defaultIntakeLabel'),
      intake_focuses: (settings.intake_focuses || []).join(', '),
      trust_artifacts: (settings.trust_artifacts || []).join(', '),
      plan_focuses: (settings.plan_focuses || []).join(', '),
      progress_prompts: (settings.progress_prompts || []).join(', '),
      consent_requirements: (settings.consent_requirements || []).join(', '),
    });
  }, [settings]);

  const groupedRequests = useMemo(() => ({
    intake: intakeRequests.filter((item) => ['new', 'qualified'].includes(item.status)),
    active: intakeRequests.filter((item) => ['scheduled', 'active', 'progress_review'].includes(item.status)),
    retention: intakeRequests.filter((item) => ['continuing', 'completed'].includes(item.status)),
  }), [intakeRequests]);

  async function saveSettings() {
    setSavingSettings(true);
    try {
      await updateContinuityOperationsSettings(businessId, {
        ...settingsForm,
        intake_focuses: parseCommaList(settingsForm.intake_focuses),
        trust_artifacts: parseCommaList(settingsForm.trust_artifacts),
        plan_focuses: parseCommaList(settingsForm.plan_focuses),
        progress_prompts: parseCommaList(settingsForm.progress_prompts),
        consent_requirements: parseCommaList(settingsForm.consent_requirements),
      });
      toast.success(copy('settingsSaved'));
      await onRefresh?.();
    } catch (error) {
      toast.error(error?.response?.data?.error || copy('settingsSaveFailed'));
    } finally {
      setSavingSettings(false);
    }
  }

  async function savePlan(event) {
    event.preventDefault();
    try {
      const payload = {
        ...planForm,
        target_templates: parseCommaList(planForm.target_templates),
        focus_areas: parseCommaList(planForm.focus_areas),
        price_cents: planForm.price_cents ? Number(planForm.price_cents) : 0,
        session_count: planForm.session_count ? Number(planForm.session_count) : null,
      };
      if (editingPlanId) await updateContinuityPlan(businessId, editingPlanId, payload);
      else await createContinuityPlan(businessId, payload);
      toast.success(editingPlanId ? copy('planUpdated') : copy('planAdded'));
      setPlanForm(EMPTY_PLAN);
      setEditingPlanId(null);
      await onRefresh?.();
    } catch (error) {
      toast.error(error?.response?.data?.error || copy('planSaveFailed'));
    }
  }

  async function saveTrustRecord(event) {
    event.preventDefault();
    try {
      if (editingTrustId) await updateContinuityTrustRecord(businessId, editingTrustId, trustForm);
      else await createContinuityTrustRecord(businessId, trustForm);
      toast.success(editingTrustId ? copy('trustRecordUpdated') : copy('trustRecordAdded'));
      setTrustForm(EMPTY_TRUST);
      setEditingTrustId(null);
      await onRefresh?.();
    } catch (error) {
      toast.error(error?.response?.data?.error || copy('trustRecordSaveFailed'));
    }
  }

  async function quickUpdateRequest(requestId, patch) {
    try {
      await updateContinuityIntakeRequest(businessId, requestId, patch);
      toast.success(copy('intakeUpdated'));
      await onRefresh?.();
    } catch (error) {
      toast.error(error?.response?.data?.error || copy('intakeUpdateFailed'));
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-line-gray-800 bg-[radial-gradient(circle_at_top_left,_rgba(16,185,129,0.16),_transparent_36%),linear-gradient(135deg,var(--surf-zinc-900),var(--surf-slate-900))] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.24)] sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full border border-line-emerald-400/60 bg-emerald-400/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-emerald-strong">
              {copy('label')}
            </span>
            <h2 className="mt-4 text-3xl font-semibold text-fg-white">{copy('title')}</h2>
            <p className="mt-3 text-sm leading-7 text-fg-gray">
              {copy('description')}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:min-w-[360px]">
            <Card label={copy('openIntakes')} value={metrics.open_requests || 0} hint={copy('upcomingAppointments', { count: metrics.upcoming_appointments || 0 })} />
            <Card label={copy('continuingClients')} value={metrics.continuity_clients || 0} hint={copy('followUpsDue', { count: metrics.follow_up_due || 0 })} />
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-4">
        <Card label={copy('nextSessionsDue')} value={metrics.next_sessions_due || 0} hint={copy('nextSessionsDueHint')} />
        <Card label={copy('completed30d')} value={metrics.completed_last_30 || 0} hint={copy('completed30dHint')} />
        <Card label={copy('activePlans')} value={metrics.active_plans || 0} hint={`${formatMoney((metrics.plan_value_cents || 0) / 100, { currency })} ${copy('liveContinuityPricing')}`} />
        <Card label={copy('trustRecords')} value={metrics.active_trust_records || 0} hint={copy('trustExpiring', { count: metrics.trust_expiring || 0 })} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_0.95fr]">
        <Section
          title={copy('intakePipeline')}
          subtitle={copy('intakePipelineSubtitle')}
          actions={<button type="button" className="bh-btn" onClick={() => onJumpTab?.('calendar')} data-track="ui.4488f299ad.1">{copy('openSchedule')}</button>}
        >
          <div className="space-y-4">
            {intakeRequests.slice(0, 12).map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-surf-gray-800 px-2.5 py-1 text-[11px] font-semibold text-fg-gray">{item.template_slug}</span>
                      <span className="rounded-full bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold text-fg-emerald-strong">{item.workflow_stage}</span>
                      <span className="rounded-full bg-sky-400/10 px-2.5 py-1 text-[11px] font-semibold text-fg-sky-strong">{item.relationship_type}</span>
                    </div>
                    <p className="mt-2 text-sm font-semibold text-fg-white">{item.primary_goal}</p>
                    <p className="mt-1 text-sm text-fg-gray-muted">
                      {item.progress_target || copy('noProgressTarget')}{item.age_or_level ? ` · ${item.age_or_level}` : ''}{item.contact_name ? ` · ${item.contact_name}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button className="bh-btn sm" type="button" onClick={() => quickUpdateRequest(item.id, { status: 'scheduled', workflow_stage: 'scheduling' })} data-track="ui.4488f299ad.2">{copy('schedule')}</button>
                    <button className="bh-btn sm" type="button" onClick={() => quickUpdateRequest(item.id, { status: 'continuing', workflow_stage: 'retention' })} data-track="ui.4488f299ad.3">{copy('continuing')}</button>
                  </div>
                </div>
              </div>
            ))}
            {intakeRequests.length === 0 ? <p className="text-sm text-fg-gray-muted">{copy('noIntakes')}</p> : null}
          </div>
        </Section>

        <Section title={copy('queueSnapshot')} subtitle={copy('queueSnapshotSubtitle')}>
          <div className="space-y-4">
            <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{copy('newQualified')}</p>
              <p className="mt-2 text-sm text-fg-gray">{copy('newQualifiedHint', { count: groupedRequests.intake.length })}</p>
            </div>
            <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{copy('activeSupport')}</p>
              <p className="mt-2 text-sm text-fg-gray">{copy('activeSupportHint', { count: groupedRequests.active.length })}</p>
            </div>
            <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{copy('retentionRhythm')}</p>
              <p className="mt-2 text-sm text-fg-gray">{copy('retentionRhythmHint', { count: groupedRequests.retention.length })}</p>
            </div>
            <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{copy('upcomingTitle')}</p>
              <div className="mt-2 space-y-2">
                {upcomingAppointments.length === 0 ? <p className="text-sm text-fg-gray-muted">{copy('noLinkedAppointments')}</p> : upcomingAppointments.slice(0, 4).map((item) => (
                  <p key={item.id} className="text-sm text-fg-gray">{item.service_name || copy('session')} · {new Date(item.start_time).toLocaleString()}</p>
                ))}
              </div>
            </div>
          </div>
        </Section>
      </div>

      <Section
        title={copy('settingsTitle')}
        subtitle={copy('settingsSubtitle')}
        actions={<button type="button" className="bh-btn primary" onClick={saveSettings} disabled={savingSettings} data-track="ui.4488f299ad.4">{savingSettings ? t('common.saving') : copy('saveSettings')}</button>}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Input label={copy('responsePromise')}><TextInput type="number" min="1" value={settingsForm.response_promise_hours} onChange={(e) => setSettingsForm((current) => ({ ...current, response_promise_hours: e.target.value }))} /></Input>
          <Input label={copy('intakeLabel')}><TextInput value={settingsForm.intake_label} onChange={(e) => setSettingsForm((current) => ({ ...current, intake_label: e.target.value }))} /></Input>
          <Input label={copy('followUpWindow')}><TextInput type="number" min="1" value={settingsForm.follow_up_window_days} onChange={(e) => setSettingsForm((current) => ({ ...current, follow_up_window_days: e.target.value }))} /></Input>
          <Input label={copy('nextSessionWindow')}><TextInput type="number" min="1" value={settingsForm.next_session_window_days} onChange={(e) => setSettingsForm((current) => ({ ...current, next_session_window_days: e.target.value }))} /></Input>
          <Input label={copy('preferredContact')}><Select value={settingsForm.preferred_contact_channel} onChange={(e) => setSettingsForm((current) => ({ ...current, preferred_contact_channel: e.target.value }))}><option value="message">{copy('message')}</option><option value="email">{copy('email')}</option><option value="call">{copy('call')}</option><option value="text">{copy('text')}</option><option value="meeting">{copy('meeting')}</option></Select></Input>
          <Input label={copy('emergencyPhone')}><TextInput value={settingsForm.emergency_contact_phone} onChange={(e) => setSettingsForm((current) => ({ ...current, emergency_contact_phone: e.target.value }))} /></Input>
          <Input label={copy('intakeFocuses')} wide><TextInput value={settingsForm.intake_focuses} onChange={(e) => setSettingsForm((current) => ({ ...current, intake_focuses: e.target.value }))} placeholder={copy('intakeFocusesPlaceholder')} /></Input>
          <Input label={copy('trustArtifacts')} wide><TextInput value={settingsForm.trust_artifacts} onChange={(e) => setSettingsForm((current) => ({ ...current, trust_artifacts: e.target.value }))} placeholder={copy('trustArtifactsPlaceholder')} /></Input>
          <Input label={copy('planFocuses')} wide><TextInput value={settingsForm.plan_focuses} onChange={(e) => setSettingsForm((current) => ({ ...current, plan_focuses: e.target.value }))} placeholder={copy('planFocusesPlaceholder')} /></Input>
          <Input label={copy('progressPrompts')} wide><TextInput value={settingsForm.progress_prompts} onChange={(e) => setSettingsForm((current) => ({ ...current, progress_prompts: e.target.value }))} placeholder={copy('progressPromptsPlaceholder')} /></Input>
          <Input label={copy('consentRequirements')} wide><TextInput value={settingsForm.consent_requirements} onChange={(e) => setSettingsForm((current) => ({ ...current, consent_requirements: e.target.value }))} placeholder={copy('consentRequirementsPlaceholder')} /></Input>
          <Input label={copy('guardianPolicy')} wide><TextArea rows={3} value={settingsForm.guardian_policy} onChange={(e) => setSettingsForm((current) => ({ ...current, guardian_policy: e.target.value }))} /></Input>
          <Input label={copy('prepExpectations')} wide><TextArea rows={3} value={settingsForm.prep_expectations} onChange={(e) => setSettingsForm((current) => ({ ...current, prep_expectations: e.target.value }))} /></Input>
          <Input label={copy('continuityPitch')} wide><TextArea rows={3} value={settingsForm.continuity_pitch} onChange={(e) => setSettingsForm((current) => ({ ...current, continuity_pitch: e.target.value }))} /></Input>
        </div>
      </Section>

      <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
        <Section title={copy('plansTitle')} subtitle={copy('plansSubtitle')}>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={savePlan} data-track="ui.4488f299ad.5">
            <Input label={copy('planName')}><TextInput value={planForm.plan_name} onChange={(e) => setPlanForm((current) => ({ ...current, plan_name: e.target.value }))} /></Input>
            <Input label={copy('type')}><Select value={planForm.plan_type} onChange={(e) => setPlanForm((current) => ({ ...current, plan_type: e.target.value }))}>{['membership', 'session_pack', 'care_plan', 'learning_plan', 'wellness_plan'].map((type) => <option key={type} value={type}>{copy(`planTypes.${type}`)}</option>)}</Select></Input>
            <Input label={copy('priceCents')}><TextInput type="number" min="0" value={planForm.price_cents} onChange={(e) => setPlanForm((current) => ({ ...current, price_cents: e.target.value }))} /></Input>
            <Input label={copy('sessionCount')}><TextInput type="number" min="0" value={planForm.session_count} onChange={(e) => setPlanForm((current) => ({ ...current, session_count: e.target.value }))} /></Input>
            <Input label={copy('cadenceLabel')}><TextInput value={planForm.cadence_label} onChange={(e) => setPlanForm((current) => ({ ...current, cadence_label: e.target.value }))} placeholder={copy('cadencePlaceholder')} /></Input>
            <Input label={copy('targetTemplates')} wide><TextInput value={planForm.target_templates} onChange={(e) => setPlanForm((current) => ({ ...current, target_templates: e.target.value }))} placeholder={copy('targetTemplatesPlaceholder')} /></Input>
            <Input label={copy('focusAreas')} wide><TextInput value={planForm.focus_areas} onChange={(e) => setPlanForm((current) => ({ ...current, focus_areas: e.target.value }))} placeholder={copy('focusAreasPlaceholder')} /></Input>
            <Input label={copy('descriptionField')} wide><TextArea rows={2} value={planForm.description} onChange={(e) => setPlanForm((current) => ({ ...current, description: e.target.value }))} /></Input>
            <div className="md:col-span-2 flex gap-3">
              <button className="bh-btn primary" type="submit" data-track="ui.4488f299ad.6">{editingPlanId ? copy('updatePlan') : copy('addPlan')}</button>
              {editingPlanId ? <button className="bh-btn" type="button" onClick={() => { setEditingPlanId(null); setPlanForm(EMPTY_PLAN); }} data-track="ui.4488f299ad.7">{copy('cancel')}</button> : null}
            </div>
          </form>
          <div className="mt-5 space-y-3">
            {plans.map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-fg-white">{item.plan_name}</p>
                      <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] font-semibold text-fg-emerald-strong">{copy(`planTypes.${item.plan_type}`)}</span>
                    </div>
                    <p className="mt-2 text-sm text-fg-gray-muted">{item.description || copy('noDescription')}</p>
                    <p className="mt-2 text-xs text-fg-gray-muted">{formatMoney((item.price_cents || 0) / 100, { currency })}{item.cadence_label ? ` · ${item.cadence_label}` : ''}</p>
                  </div>
                  <div className="flex gap-2">
                    <button className="bh-btn sm" type="button" onClick={() => {
                      setEditingPlanId(item.id);
                      setPlanForm({
                        plan_name: item.plan_name || '',
                        plan_type: item.plan_type || 'membership',
                        target_templates: (item.target_templates || []).join(', '),
                        description: item.description || '',
                        price_cents: item.price_cents || '',
                        session_count: item.session_count || '',
                        cadence_label: item.cadence_label || '',
                        focus_areas: (item.focus_areas || []).join(', '),
                        active: item.active !== false,
                      });
                    }} data-track="ui.4488f299ad.8">{copy('edit')}</button>
                    <button className="bh-btn sm" type="button" onClick={async () => {
                      try {
                        await deleteContinuityPlan(businessId, item.id);
                        toast.success(copy('planRemoved'));
                        await onRefresh?.();
                      } catch (error) {
                        toast.error(error?.response?.data?.error || copy('planRemoveFailed'));
                      }
                    }} data-track="ui.4488f299ad.9">{copy('delete')}</button>
                  </div>
                </div>
              </div>
            ))}
            {plans.length === 0 ? <p className="text-sm text-fg-gray-muted">{copy('noPlans')}</p> : null}
          </div>
        </Section>

        <Section title={copy('trustTitle')} subtitle={copy('trustSubtitle')}>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={saveTrustRecord} data-track="ui.4488f299ad.10">
            <Input label={copy('recordType')}><TextInput value={trustForm.record_type} onChange={(e) => setTrustForm((current) => ({ ...current, record_type: e.target.value }))} /></Input>
            <Input label={copy('titleField')}><TextInput value={trustForm.title} onChange={(e) => setTrustForm((current) => ({ ...current, title: e.target.value }))} /></Input>
            <Input label={copy('issuer')}><TextInput value={trustForm.issuer} onChange={(e) => setTrustForm((current) => ({ ...current, issuer: e.target.value }))} /></Input>
            <Input label={copy('statusField')}><Select value={trustForm.status} onChange={(e) => setTrustForm((current) => ({ ...current, status: e.target.value }))}>{['active', 'expiring', 'expired', 'archived'].map((status) => <option key={status} value={status}>{copy(`statuses.${status}`)}</option>)}</Select></Input>
            <Input label={copy('expiresOn')}><TextInput type="date" value={trustForm.expires_on} onChange={(e) => setTrustForm((current) => ({ ...current, expires_on: e.target.value }))} /></Input>
            <Input label={copy('documentUrl')}><TextInput value={trustForm.document_url} onChange={(e) => setTrustForm((current) => ({ ...current, document_url: e.target.value }))} /></Input>
            <Input label={copy('notesField')} wide><TextArea rows={3} value={trustForm.notes} onChange={(e) => setTrustForm((current) => ({ ...current, notes: e.target.value }))} /></Input>
            <div className="md:col-span-2 flex gap-3">
              <button className="bh-btn primary" type="submit" data-track="ui.4488f299ad.11">{editingTrustId ? copy('updateRecord') : copy('addRecord')}</button>
              {editingTrustId ? <button className="bh-btn" type="button" onClick={() => { setEditingTrustId(null); setTrustForm(EMPTY_TRUST); }} data-track="ui.4488f299ad.12">{copy('cancel')}</button> : null}
            </div>
          </form>
          <div className="mt-5 space-y-3">
            {trustRecords.map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-950 px-4 py-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-fg-white">{item.title}</p>
                      <span className="rounded-full bg-sky-400/10 px-2 py-0.5 text-[11px] font-semibold text-fg-sky-strong">{copy(`statuses.${item.status}`)}</span>
                    </div>
                    <p className="mt-2 text-sm text-fg-gray-muted">{item.record_type}{item.issuer ? ` · ${item.issuer}` : ''}{item.expires_on ? ` · ${copy('expiresOnText', { date: item.expires_on })}` : ''}</p>
                  </div>
                  <div className="flex gap-2">
                    <button className="bh-btn sm" type="button" onClick={() => {
                      setEditingTrustId(item.id);
                      setTrustForm({
                        record_type: item.record_type || '',
                        title: item.title || '',
                        issuer: item.issuer || '',
                        status: item.status || 'active',
                        expires_on: item.expires_on || '',
                        document_url: item.document_url || '',
                        notes: item.notes || '',
                      });
                    }} data-track="ui.4488f299ad.13">{copy('edit')}</button>
                    <button className="bh-btn sm" type="button" onClick={async () => {
                      try {
                        await deleteContinuityTrustRecord(businessId, item.id);
                        toast.success(copy('trustRecordRemoved'));
                        await onRefresh?.();
                      } catch (error) {
                        toast.error(error?.response?.data?.error || copy('trustRecordRemoveFailed'));
                      }
                    }} data-track="ui.4488f299ad.14">{copy('delete')}</button>
                  </div>
                </div>
              </div>
            ))}
            {trustRecords.length === 0 ? <p className="text-sm text-fg-gray-muted">{copy('noTrustRecords')}</p> : null}
          </div>
        </Section>
      </div>
    </div>
  );
}

// OxSteed Invest entity fundraising: edit a private draft raise.
//
// A draft opportunity can be fixed here; the form reuses the raise-page
// fields (title, purpose, target, minimum, deadline, valuation rule, use
// of proceeds, intermediary reference, and the entity-details fields) and
// saves through PUT /api/invest/opportunities/:id with the opportunity's
// expectedVersion, so a stale read cannot overwrite a newer draft. Saving
// never publishes: the draft stays private, and submitting it for review
// only sends it for review. Agreement text is NOT edited here; agreement
// versions are created from the manage page. Once the opportunity leaves
// draft, direct edits are refused (409 invest_opportunity_amendment_required)
// and material changes go through the controlled amendment process with
// investor notice and reconfirmation. There is no reviewer
// effective/reject step for amendments: the API offers draft-to-proposed
// only, and the controlled process is notice plus reconfirmation, which
// already exists. All rendering is projection-only: the page reads
// GET /api/me/access through investAccessFromProjection and never checks
// role or mode.
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { getOpportunity, getOpportunityPreview, submitOpportunityForReview, updateOpportunity, listMyOpportunities } from '../../api/invest';
import { investAccessFromProjection } from '../../utils/invest';
import { opportunityStatusLabel, InvestPageScope, useInvestLifecycle, investList, investRecord, projectionPending, investUsdInput, formatInvestCents, parseInvestUsd as parseAmountToCents, InvestAnswers, InvestVerificationNote, InvestError, InvestLoading, InvestNotice, InvestSection, InvestField, formatInvestDate, investButtonClassName, investInputClassName, investSecondaryButtonClassName } from './InvestShared';

const EMPTY_FORM = {
  title: '',
  purpose: '',
  target: '',
  minimum: '',
  deadline: '',
  valuationRule: '',
  useOfProceeds: '',
  intermediaryRef: '',
  legalDetails: '',
  financials: '',
  ownership: '',
  risks: '',
  relatedParties: '',
};

/** ISO timestamp to its UTC calendar date; unchanged timestamps are preserved. */
function toDateInputValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0,10);
}

function formFromOpportunity(opportunity) {
  const details = opportunity.details || {};
  return {
    title: opportunity.title || '',
    purpose: opportunity.purpose || '',
    target: investUsdInput(opportunity.targetCents),
    minimum: investUsdInput(opportunity.minimumCents),
    deadline: toDateInputValue(opportunity.deadlineAt),
    valuationRule: opportunity.valuationRule || '',
    useOfProceeds: opportunity.useOfProceeds || '',
    intermediaryRef: opportunity.intermediaryRef || '',
    legalDetails: details.legalDetails == null ? '' : typeof details.legalDetails === 'string' ? details.legalDetails : JSON.stringify(details.legalDetails,null,2),
    financials: details.financials == null ? '' : typeof details.financials === 'string' ? details.financials : JSON.stringify(details.financials,null,2),
    ownership: details.ownership == null ? '' : typeof details.ownership === 'string' ? details.ownership : JSON.stringify(details.ownership,null,2),
    risks: details.risks == null ? '' : typeof details.risks === 'string' ? details.risks : JSON.stringify(details.risks,null,2),
    relatedParties: details.relatedParties == null ? '' : typeof details.relatedParties === 'string' ? details.relatedParties : JSON.stringify(details.relatedParties,null,2),
  };
}

export default function InvestEntityRaiseEditPage() {
  return <InvestPageScope Content={InvestEntityRaiseEditPageContent} />;
}
function InvestEntityRaiseEditPageContent() {
  const life = useInvestLifecycle();
  const { id } = useParams();
  const { user } = useAuth();
  const { t } = useTranslation();
  const projection = useAccessProjection(user);
  const access = investAccessFromProjection(projection);
  const [opportunity, setOpportunity] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState(null);
  const [submitted, setSubmitted] = useState(false);

  const load = useCallback(async () => {
    const token = life.readStart();
    setLoading(true); setOpportunity(null); setPreview(null); setSaved(false);
    setError(null);
    try {
      const mine = await listMyOpportunities();
      if (!life.readCurrent(token)) return;
      if (!investList(mine?.opportunities).some(opp => String(opp.id) === String(id))) throw new Error('Raise not in current entity scope');
      const { opportunity: loaded } = await getOpportunity(id);
      if (!life.readCurrent(token)) return;
      investRecord(loaded,id); setOpportunity(loaded);
      setForm(formFromOpportunity(loaded));
    } catch (e) {
      if (life.readCurrent(token)) setError(e?.response?.data?.error || e.message || t('invest.entity.edit.error.loadFailed'));
    } finally {
      if (life.readCurrent(token)) setLoading(false);
    }
  }, [id, t, life]);

  useEffect(() => { if (access.investEnabled) load(); else if (!projectionPending(projection)) setLoading(false); return () => life.invalidate(); }, [access.investEnabled, projection, load, life]);

  const setField = (name, value) => { if (!busy) { setSaved(false); setPreview(null); setForm(prev => ({ ...prev, [name]: value })); } };

  const validate = () => {
    if (!form.title.trim()) return t('invest.entity.raise.errors.title');
    if (!form.purpose.trim()) return t('invest.entity.raise.errors.purpose');
    const targetCents = parseAmountToCents(form.target);
    if (!targetCents) return t('invest.entity.raise.errors.target');
    const minimumCents = form.minimum.trim() ? parseAmountToCents(form.minimum, true) : 0;
    if (minimumCents === null || minimumCents > targetCents) return t('invest.entity.raise.errors.minimum');
    if (!form.deadline || Number.isNaN(new Date(form.deadline).getTime()) || new Date(form.deadline) <= new Date()) {
      return t('invest.entity.raise.errors.deadline');
    }
    if (!form.valuationRule.trim()) return t('invest.entity.raise.errors.valuation');
    if (!form.useOfProceeds.trim()) return t('invest.entity.raise.errors.useOfProceeds');
    return null;
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!access.investEnabled || loading || error || opportunity?.status !== 'draft') return;
    const problem = validate();
    if (problem) {
      setFormError(problem);
      return;
    }
    const token = life.actionStart(); if (!token) return;
    setFormError(null); setBusy(true);
    try {
      const original = formFromOpportunity(opportunity);
      const payload = { expectedVersion: opportunity.expectedVersion };
      for (const key of ['title','purpose','valuationRule','useOfProceeds','intermediaryRef']) {
        if (form[key] !== original[key]) payload[key] = form[key].trim() || null;
      }
      if (form.target !== original.target) payload.targetCents = parseAmountToCents(form.target);
      if (form.minimum !== original.minimum) payload.minimumCents = form.minimum.trim() ? parseAmountToCents(form.minimum,true) : 0;
      if (form.deadline !== original.deadline) payload.deadlineAt = new Date(form.deadline).toISOString();
      const details = { ...(opportunity.details || {}) };
      let detailChanged = false;
      for (const key of ['legalDetails','financials','ownership','risks','relatedParties']) if (form[key] !== original[key]) {
        detailChanged = true; if (form[key].trim()) details[key] = form[key].trim(); else delete details[key];
      }
      if (detailChanged) payload.details = details;
      const { opportunity: updated } = await updateOpportunity(id, payload);
      if (!life.actionCurrent(token)) return;
      investRecord(updated,id); setOpportunity(updated); setForm(formFromOpportunity(updated)); setSaved(true);
      try {
        const loaded = await getOpportunityPreview(id);
        if (life.actionCurrent(token)) { investRecord(loaded?.opportunity,id); setPreview(loaded); }
      } catch { if (life.actionCurrent(token)) { setPreview(null); setFormError(t('invest.common.sectionLoadFailed')); } }
    } catch (e) {
      if (!life.actionCurrent(token)) return;
      if (e?.response?.data?.code === 'invest_opportunity_amendment_required') {
        setFormError(t('invest.entity.edit.error.amendmentRequired'));
      } else {
        setFormError(e?.response?.data?.error || e.message || t('invest.entity.edit.error.saveFailed'));
      }
    } finally {
      life.actionFinish(token); if (life.alive()) setBusy(false);
    }
  };

  const submitForReview = async () => {
    if (!opportunity || !saved || submitted || !access.investEnabled || opportunity.status !== 'draft' || !opportunity.currentAgreementVersionId) return;
    const token = life.actionStart(); if (!token) return;
    setBusy(true);
    setFormError(null);
    try {
      const result = await submitOpportunityForReview(opportunity.id);
      if (!life.actionCurrent(token)) return;
      const next = investRecord(result?.opportunity,id);
      if (next.status !== 'submitted' || result.published !== false) throw new Error('Review submission not confirmed');
      setOpportunity(next); setSubmitted(true);
    } catch (e) {
      if (life.actionCurrent(token)) setFormError(e?.response?.data?.error || e.message || t('invest.entity.raise.error.submitFailed'));
    } finally {
      life.actionFinish(token); if (life.alive()) setBusy(false);
    }
  };

  const isDraft = opportunity && opportunity.status === 'draft';

  return (
    <PageShell>
      <div className="invest-experience mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{t('invest.entity.edit.title')}</h1>
        <p className="mt-2 text-sm text-fg-gray-muted leading-relaxed">{t('invest.entity.edit.intro')}</p>

        {(projectionPending(projection) || loading) ? <InvestLoading label={t('invest.common.loading')} /> : null}
        {!projectionPending(projection) && !access.investEnabled ? (
          <div className="mt-6"><InvestNotice tone="warn">{t('invest.common.notAvailable')}</InvestNotice></div>
        ) : null}
        {error ? <div className="mt-6"><InvestError message={error} retryLabel={t('invest.common.retry')} onRetry={load} /></div> : null}

        {!loading && !error && access.investEnabled && opportunity && !isDraft ? (
          <div className="mt-6 flex flex-col gap-4">
            <InvestNotice tone="warn">{t('invest.entity.edit.notEditable.copy')}</InvestNotice>
            <div>
              <Link to={`/invest/entity/raises/${opportunity.id}`} className={investSecondaryButtonClassName}>
                {t('invest.entity.raise.manageLink')}
              </Link>
            </div>
          </div>
        ) : null}

        {!loading && !error && access.investEnabled && isDraft ? (
          <form onSubmit={submit} className="mt-6 flex flex-col gap-6">
            <InvestNotice tone="info">{t('invest.entity.edit.draftNotice')}</InvestNotice>
            <InvestSection title={t('invest.entity.raise.sections.raise.title')} hint={t('invest.entity.raise.sections.raise.hint')}>
              <InvestField label={t('invest.entity.raise.form.title.label')}>
                <input type="text" value={form.title} onChange={(e) => setField('title', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.purpose.label')} hint={t('invest.entity.raise.form.purpose.hint')}>
                <textarea rows={3} value={form.purpose} onChange={(e) => setField('purpose', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.target.label')} hint={t('invest.entity.raise.form.target.hint')}>
                <input type="text" inputMode="decimal" value={form.target} onChange={(e) => setField('target', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.minimum.label')} hint={t('invest.entity.raise.form.minimum.hint')}>
                <input type="text" inputMode="decimal" value={form.minimum} onChange={(e) => setField('minimum', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.deadline.label')} hint={t('invest.entity.raise.form.deadline.hint')}>
                <input type="date" value={form.deadline} onChange={(e) => setField('deadline', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.valuation.label')} hint={t('invest.entity.raise.form.valuation.hint')}>
                <input type="text" value={form.valuationRule} onChange={(e) => setField('valuationRule', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.useOfProceeds.label')}>
                <textarea rows={3} value={form.useOfProceeds} onChange={(e) => setField('useOfProceeds', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.intermediary.label')} hint={t('invest.entity.raise.form.intermediary.hint')}>
                <input type="text" value={form.intermediaryRef} onChange={(e) => setField('intermediaryRef', e.target.value)} className={investInputClassName} />
              </InvestField>
            </InvestSection>

            <InvestSection title={t('invest.entity.raise.sections.details.title')} hint={t('invest.entity.raise.sections.details.hint')}>
              <InvestField label={t('invest.entity.raise.form.legal.label')} hint={t('invest.entity.raise.form.legal.hint')}>
                <textarea rows={4} value={form.legalDetails} onChange={(e) => setField('legalDetails', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.financials.label')} hint={t('invest.entity.raise.form.financials.hint')}>
                <textarea rows={4} value={form.financials} onChange={(e) => setField('financials', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.ownership.label')}>
                <textarea rows={3} value={form.ownership} onChange={(e) => setField('ownership', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.risks.label')}>
                <textarea rows={3} value={form.risks} onChange={(e) => setField('risks', e.target.value)} className={investInputClassName} />
              </InvestField>
              <InvestField label={t('invest.entity.raise.form.relatedParties.label')} hint={t('invest.entity.raise.form.relatedParties.hint')}>
                <textarea rows={3} value={form.relatedParties} onChange={(e) => setField('relatedParties', e.target.value)} className={investInputClassName} />
              </InvestField>
            </InvestSection>

            {formError ? <p className="text-sm text-fg-red" role="alert">{formError}</p> : null}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className={investButtonClassName}>
                {busy ? t('invest.entity.edit.saving') : t('invest.entity.edit.save')}
              </button>
              <Link to={`/invest/entity/raises/${opportunity.id}`} className={investSecondaryButtonClassName}>
                {t('invest.entity.raise.manageLink')}
              </Link>
            </div>
          </form>
        ) : null}

        {saved && opportunity && access.investEnabled ? (
          <div className="mt-6 flex flex-col gap-6">
            <InvestNotice tone="ok">{t('invest.entity.edit.saved.title')}</InvestNotice>
            <InvestSection title={opportunity.title} hint={t('invest.entity.edit.saved.copy')}>
              <p className="text-sm text-fg-gray">
                {opportunityStatusLabel(opportunity.status, t)}
                {' - '}
                {t('invest.entity.raise.created.target', { amount: formatInvestCents(opportunity.targetCents, 'USD') })}
                {' - '}
                {formatInvestDate(opportunity.deadlineAt)}
              </p>
              {submitted ? (
                <InvestNotice tone="ok">{t('invest.entity.raise.submitted.copy')}</InvestNotice>
              ) : (
                <>
                  <InvestNotice tone="warn">{t('invest.entity.raise.submitReviewNote')}</InvestNotice>
                  <div>
                    <button type="button" disabled={busy || !opportunity.currentAgreementVersionId} onClick={submitForReview} className={investButtonClassName}>
                      {t('invest.entity.raise.submitReview')}
                    </button>
                  </div>
                </>
              )}
              {formError ? <p className="text-sm text-fg-red" role="alert">{formError}</p> : null}
              <div>
                <Link to={`/invest/entity/raises/${opportunity.id}`} className={investSecondaryButtonClassName}>
                  {t('invest.entity.raise.manageLink')}
                </Link>
              </div>
            </InvestSection>

            {preview ? (
              <InvestSection title={t('invest.entity.raise.preview.title')} hint={t('invest.entity.raise.preview.hint')}>
                <InvestAnswers answers={preview.answers || []} />
                {preview.verification ? (
                  <InvestVerificationNote verification={preview.verification} className="text-xs text-fg-gray-muted leading-relaxed" />
                ) : null}
              </InvestSection>
            ) : null}
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}

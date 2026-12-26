import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, FileText, ShieldCheck } from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import useAuth from '../hooks/useAuth';
import api from '../api/axios';

export default function NewWorkAgreementPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const jobId = params.get('jobId');

  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState('');
  const [warrantyMonths, setWarrantyMonths] = useState(6);
  const [warrantyTerms, setWarrantyTerms] = useState('');
  const [reimbursementTerms, setReimbursementTerms] = useState('');
  const [scope, setScope] = useState('');
  const [timeline, setTimeline] = useState('');
  const [extraTerms, setExtraTerms] = useState('');
  const [price, setPrice] = useState('');

  useEffect(() => {
    if (!jobId) { setLoading(false); return; }
    api.get(`/jobs/${jobId}`)
      .then((r) => {
        const j = r.data?.job || r.data;
        setJob(j);
        if (j?.description) setScope((prev) => prev || String(j.description));
        const cents = Number(j?.final_price_cents ?? j?.job_value_cents ?? j?.budget_max_cents);
        if (Number.isInteger(cents) && cents > 0) setPrice((prev) => prev || (cents / 100).toFixed(2));
      })
      .catch(() => setError(t('workAgreement.jobLoadError')))
      .finally(() => setLoading(false));
  }, [jobId, t]);

  const draftWithAi = async () => {
    setDrafting(true);
    setError('');
    try {
      const { data } = await api.post('/work-agreements/draft', { jobId });
      const d = data.draft || {};
      if (d.warrantyMonths) setWarrantyMonths(d.warrantyMonths);
      if (d.warrantyTerms) setWarrantyTerms(d.warrantyTerms);
      if (d.reimbursementTerms) setReimbursementTerms(d.reimbursementTerms);
      if (d.scope) setScope(String(d.scope));
      if (d.timeline) setTimeline(String(d.timeline));
      if (d.terms) setExtraTerms(String(d.terms));
      if (Number.isInteger(d.priceCents) && d.priceCents >= 0) setPrice((d.priceCents / 100).toFixed(2));
    } catch (e) {
      setError(e.response?.data?.error || t('workAgreement.draftError'));
    } finally {
      setDrafting(false);
    }
  };

  const create = async () => {
    setCreating(true);
    setError('');
    try {
      const priceNumber = Number(price);
      const priceCents = price !== '' && Number.isFinite(priceNumber) && priceNumber >= 0
        ? Math.round(priceNumber * 100)
        : undefined;
      const wm = Number(warrantyMonths);
      const { data } = await api.post('/work-agreements', {
        jobId,
        warrantyMonths: Number.isInteger(wm) ? wm : 6,
        warrantyTerms: warrantyTerms.trim() || undefined,
        reimbursementTerms: reimbursementTerms.trim() || undefined,
        content: {
          title: job?.title || undefined,
          scope: scope.trim() || job?.title || undefined,
          timeline: timeline.trim() || undefined,
          terms: extraTerms.trim() || undefined,
          priceCents,
          warrantyMonths: Number.isInteger(wm) ? wm : 6,
          warrantyTerms: warrantyTerms.trim() || undefined,
          reimbursementTerms: reimbursementTerms.trim() || undefined,
        },
      });
      const newId = data?.id || data?.agreement?.id;
      if (!newId) throw new Error('missing agreement id');
      navigate(`/agreements/${newId}`);
    } catch (e) {
      setError(e.response?.data?.error || t('workAgreement.createError'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <PageShell>
      <PageMeta
        title={t('workAgreement.newTitle')}
        description={t('workAgreement.newDescription')}
        url="/agreements/new"
      />
      <main className="wa-new">
        <Link to={jobId ? `/jobs/${jobId}` : '/jobs'} className="wa-back">
          <ArrowLeft size={16} aria-hidden="true" />
          {t('workAgreement.backToJob')}
        </Link>
        <h1>{t('workAgreement.newHeading')}</h1>
        <p className="wa-records-note">
          <ShieldCheck size={16} aria-hidden="true" />
          {t('workAgreement.recordsNote')}
        </p>

        {loading && <p>{t('workAgreement.loading')}</p>}
        {!loading && !jobId && (
          <p className="wa-error">{t('workAgreement.noJob')}</p>
        )}
        {!loading && job && (
          <section className="wa-card">
            <h2><FileText size={18} aria-hidden="true" /> {job.title || t('workAgreement.job')}</h2>
            {job.description && <p className="wa-muted">{String(job.description).slice(0, 300)}</p>}

            <label className="wa-field">
              <span>{t('workAgreement.scopeLabel')}</span>
              <textarea rows={4} value={scope} onChange={(e) => setScope(e.target.value)} required />
            </label>
            <label className="wa-field">
              <span>{t('workAgreement.priceLabel')}</span>
              <input type="number" min="0" step="0.01" inputMode="decimal" value={price}
                onChange={(e) => setPrice(e.target.value)} />
            </label>
            <label className="wa-field">
              <span>{t('workAgreement.timelineLabel')}</span>
              <input type="text" value={timeline} onChange={(e) => setTimeline(e.target.value)} />
            </label>
            <label className="wa-field">
              <span>{t('workAgreement.extraTermsLabel')}</span>
              <textarea rows={3} value={extraTerms} onChange={(e) => setExtraTerms(e.target.value)} />
            </label>
            <label className="wa-field">
              <span>{t('workAgreement.warrantyMonths')}</span>
              <input type="number" min="0" max="60" value={warrantyMonths}
                onChange={(e) => setWarrantyMonths(e.target.value)} />
            </label>
            <label className="wa-field">
              <span>{t('workAgreement.warrantyTermsLabel')}</span>
              <textarea rows={3} value={warrantyTerms} onChange={(e) => setWarrantyTerms(e.target.value)}
                placeholder={t('workAgreement.warrantyTermsPh')} />
            </label>
            <label className="wa-field">
              <span>{t('workAgreement.reimbursementLabel')}</span>
              <textarea rows={3} value={reimbursementTerms} onChange={(e) => setReimbursementTerms(e.target.value)}
                placeholder={t('workAgreement.reimbursementPh')} />
            </label>

            {error && <p className="wa-error" role="alert">{error}</p>}
            <div className="wa-actions">
              <button type="button" className="wa-secondary" onClick={draftWithAi} disabled={drafting || creating || !user} data-track="ui.eded2e51d3.1">
                {drafting
                  ? t('workAgreement.drafting')
                  : t('workAgreement.draftCta')}
              </button>
              <button type="button" className="wa-primary" onClick={create} disabled={creating || drafting || !user || !scope.trim()} data-track="ui.eded2e51d3.2">
                {creating
                  ? t('workAgreement.creating')
                  : t('workAgreement.createCta')}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
            {!user && <p className="wa-muted">{t('workAgreement.signInRequired')}</p>}
          </section>
        )}
      </main>
    </PageShell>
  );
}

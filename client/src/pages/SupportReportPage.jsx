import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { supportTicketIdentity } from '../components/support/supportTicketState';
import './FooterMissingPages.css';

// D-1789: posts the exact submitSupportRequest shape
// (server/controllers/supportController.js): { name, email, subject,
// message, category, priority, sender_language }. Category is restricted
// to the server allowlist; priority to low/normal/high/urgent. The server
// answers 201 { ticket_id, ticket_number }. A dispute about a job with a
// signed work agreement and no warranty claim is refused 409
// (warranty_claim_required); D-3152 shows translated copy by code,
 // never raw server English.
const CATEGORIES = ['general', 'billing', 'technical', 'account', 'dispute', 'verification', 'accessibility', 'other'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

export default function SupportReportPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  // D-2942: signed-in identity is the session, locked here and
  // enforced on the server; only guests type name and email.
  const identity = supportTicketIdentity(user);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [priority, setPriority] = useState('normal');
  const [message, setMessage] = useState('');
  const [jobId, setJobId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [ticket, setTicket] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const { data } = await api.post('/support/request', {
        name: identity.signedIn ? identity.name : name.trim(),
        email: identity.signedIn ? identity.email : email.trim(),
        subject: subject.trim(),
        message: message.trim(),
        category,
        priority,
        sender_language: i18n.resolvedLanguage || i18n.language || 'en',
        ...(jobId.trim() ? { job_id: jobId.trim() } : {}),
      });
      setTicket({ id: data?.ticket_id, number: data?.ticket_number, jobNotLinked: Boolean(jobId.trim()) && data?.job_linked === false });
    } catch (err) {
      const code = err?.response?.data?.code || err?.response?.data?.error?.code;
      setError(code === 'warranty_claim_required'
        ? t('supportReport.warrantyClaimRequired')
        : t('supportReport.errorGeneric'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageShell>
      <PageMeta title={t('supportReport.metaTitle')} description={t('supportReport.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('supportReport.title')}</h1>
            <p className="fm-lead">{t('supportReport.lead')}</p>
          </div>

          {ticket ? (
            <div className="fm-card" role="status">
              <div className="fm-success">
                <strong>{t('supportReport.successTitle')}</strong>
                {t('supportReport.successBody', { number: ticket.number || '' })}
              </div>
              {ticket.jobNotLinked ? <p className="fm-small" role="status">{t('supportReport.jobNotLinked')}</p> : null}
              <div className="fm-actions">
                {user && ticket.id ? (
                  <Link className="ox-btn ox-btn-primary" to={`/support/my-tickets/${ticket.id}`}>{t('supportReport.viewTicket')}</Link>
                ) : null}
                {user ? (
                  <Link className="ox-btn ox-btn-secondary" to="/dashboard">{t('supportReport.backToDashboard')}</Link>
                ) : (
                  <Link className="ox-btn ox-btn-secondary" to="/support">{t('supportReport.backToSupport')}</Link>
                )}
              </div>
            </div>
          ) : (
            <div className="fm-card">
              <form className="fm-form" onSubmit={submit}>
                {error ? <div className="fm-error" role="alert">{error}</div> : null}
                <div className="fm-field-row fm-field-row-2">
                  <div className="fm-field">
                    <label htmlFor="support-report-name">{t('supportReport.name')}</label>
                    <input id="support-report-name" type="text" autoComplete="name" required readOnly={identity.signedIn} value={identity.signedIn ? identity.name : name} onChange={(e) => setName(e.target.value)} />
                  </div>
                  <div className="fm-field">
                    <label htmlFor="support-report-email">{t('supportReport.email')}</label>
                    <input id="support-report-email" type="email" autoComplete="email" required readOnly={identity.signedIn} value={identity.signedIn ? identity.email : email} onChange={(e) => setEmail(e.target.value)} />
                  </div>
                </div>
                <div className="fm-field">
                  <label htmlFor="support-report-subject">{t('supportReport.subject')}</label>
                  <input id="support-report-subject" type="text" required value={subject} onChange={(e) => setSubject(e.target.value)} />
                </div>
                <div className="fm-field-row fm-field-row-2">
                  <div className="fm-field">
                    <label htmlFor="support-report-category">{t('supportReport.category')}</label>
                    <select id="support-report-category" value={category} onChange={(e) => setCategory(e.target.value)}>
                      {CATEGORIES.map((c) => <option key={c} value={c}>{t(`supportReport.categories.${c}`)}</option>)}
                    </select>
                  </div>
                  <div className="fm-field">
                    <label htmlFor="support-report-priority">{t('supportReport.priority')}</label>
                    <select id="support-report-priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
                      {PRIORITIES.map((p) => <option key={p} value={p}>{t(`supportReport.priorities.${p}`)}</option>)}
                    </select>
                  </div>
                </div>
                <div className="fm-field">
                  <label htmlFor="support-report-message">{t('supportReport.message')}</label>
                  <textarea id="support-report-message" required value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('supportReport.messagePlaceholder')} />
                </div>
                <div className="fm-field">
                  <label htmlFor="support-report-job">{t('supportReport.jobId')}</label>
                  <input id="support-report-job" type="text" value={jobId} onChange={(e) => setJobId(e.target.value)} placeholder={t('supportReport.jobIdPlaceholder')} />
                  <p className="fm-small">{t('supportReport.jobIdHint')}</p>
                </div>
                <div className="fm-actions">
                  <button type="submit" className="ox-btn ox-btn-primary" disabled={submitting}>
                    {submitting ? t('supportReport.submitting') : t('supportReport.submit')}
                  </button>
                  <Link className="ox-btn ox-btn-secondary" to="/safety">{t('supportReport.safetyCta')}</Link>
                </div>
                <p className="fm-small">{t('supportReport.disputeNote')}</p>
              </form>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}

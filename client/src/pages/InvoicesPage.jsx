import { useEffect, useMemo, useState } from 'react';
import HelperWorkNotice from '../components/HelperWorkNotice';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  ArrowRight,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Mail,
  PackageSearch,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { useAuth } from '../hooks/useAuth';
import invoicesApi from '../api/invoices';
import InvoiceOxsteedCreditPay from '../components/invoices/InvoiceOxsteedCreditPay';
import InvoiceStripeCardPay from '../components/invoices/InvoiceStripeCardPay';
import HelperStripeConnectBanner from '../components/invoices/HelperStripeConnectBanner';
import './InvoicesPage.css';

function centsToMoney(cents, language) {
  const value = Number(cents || 0) / 100;
  return new Intl.NumberFormat(language || undefined, {
    style: 'currency',
    currency: 'USD',
  }).format(value);
}

function formatDate(value, language, fallback) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleDateString(language || undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function statusLabel(status = 'draft', t) {
  const normalized = String(status || 'draft').toLowerCase();
  const map = {
    draft: t('invoices.statusDraft'),
    sent: t('invoices.statusSent'),
    issued: t('invoices.statusIssued'),
    paid: t('invoices.statusPaid'),
    overdue: t('invoices.statusOverdue'),
    cancelled: t('invoices.statusCancelled'),
    partial: t('invoices.statusPartial'),
    outstanding: t('invoices.statusOutstanding'),
  };
  return map[normalized] || normalized.replace(/_/g, ' ').replace(/^\w/, (char) => char.toUpperCase());
}

function invoiceDate(invoice) {
  return invoice.issued_at || invoice.issue_date || invoice.created_at;
}

function invoiceDueDate(invoice) {
  return invoice.due_at || invoice.due_date;
}

function invoiceAmount(invoice) {
  if (invoice.amount_cents !== undefined) return Number(invoice.amount_cents || 0);
  if (invoice.total_cents !== undefined) return Number(invoice.total_cents || 0);
  if (invoice.total !== undefined) return Math.round(Number(invoice.total || 0) * 100);
  return 0;
}

function invoiceBalanceCents(invoice) {
  const totalCents = invoiceAmount(invoice);
  const paidCents = invoice.amount_paid !== undefined && invoice.amount_paid !== null
    ? Math.round(Number(invoice.amount_paid) * 100)
    : 0;
  return Math.max(0, totalCents - paidCents);
}

export default function InvoicesPage() {
  const { t, i18n } = useTranslation();
  const { user, hasHelperAccess } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [resendingEmail, setResendingEmail] = useState(null);
  const [view, setView] = useState(searchParams.get('view') || 'all');

  useEffect(() => {
    loadInvoices(view);
  }, [view]);

  useEffect(() => {
    const invoiceId = searchParams.get('invoiceId');
    if (!invoiceId || loading || !invoices.length) return;
    const match = invoices.find((inv) => String(inv.id) === String(invoiceId)
      || String(inv.source_id) === String(invoiceId));
    if (match) setSelectedInvoice(match);
  }, [searchParams, invoices, loading]);

  const loadInvoices = async (activeView = view) => {
    try {
      setLoading(true);
      const response = await invoicesApi.listInvoices(50, 0, activeView);
      const nextInvoices = response.data.invoices || [];
      setInvoices(nextInvoices);
      return nextInvoices;
    } catch (err) {
      toast.error(t('invoices.loadError') || 'Failed to load invoices');
      console.error('Failed to load invoices', err);
      return null;
    } finally {
      setLoading(false);
    }
  };

  const handleInvoicePaid = async () => {
    const invoiceKey = selectedInvoice
      ? (selectedInvoice.source_id != null
        ? String(selectedInvoice.source_id)
        : String(selectedInvoice.id))
      : null;
    const nextInvoices = await loadInvoices(view);
    if (!invoiceKey || !nextInvoices?.length) return;
    const match = nextInvoices.find(
      (inv) => String(inv.id) === invoiceKey || String(inv.source_id) === invoiceKey,
    );
    if (match) setSelectedInvoice(match);
  };

  const handleResendEmail = async (invoiceId) => {
    try {
      setResendingEmail(invoiceId);
      await invoicesApi.resendInvoiceEmail(invoiceId);
      toast.success(t('invoices.emailResent') || 'Invoice email sent successfully');
    } catch (err) {
      toast.error(t('invoices.emailError') || 'Failed to send invoice email');
      console.error('Failed to resend email', err);
    } finally {
      setResendingEmail(null);
    }
  };

  const stats = useMemo(() => {
    const total = invoices.reduce((sum, invoice) => sum + invoiceAmount(invoice), 0);
    const paid = invoices
      .filter((invoice) => invoice.status === 'paid')
      .reduce((sum, invoice) => sum + invoiceAmount(invoice), 0);
    const outstanding = invoices
      .filter((invoice) => ['issued', 'sent', 'overdue', 'partial', 'draft'].includes(invoice.status))
      .reduce((sum, invoice) => sum + invoiceBalanceCents(invoice), 0);
    const overdueCount = invoices.filter((invoice) => invoice.status === 'overdue').length;
    return { total, paid, outstanding, overdueCount };
  }, [invoices]);

  const isHelper = hasHelperAccess || user?.role === 'business';
  const language = i18n.resolvedLanguage || i18n.language;
  const notSetText = t('invoices.notSet');
  const notListedText = t('invoices.notListed');

  return (
    <PageShell>
      <HelperWorkNotice />
      <PageMeta
        title={t('invoices.metaTitle')}
        description={t('invoices.metaDescription')}
      />
      <div className="invoices-page">
        <header className="invoices-hero">
          <div>
            <p className="invoices-kicker">{t('invoices.kicker')}</p>
            <h1>{t('invoices.title') || 'My Invoices'}</h1>
            <p>
              {t('invoices.heroDescription')}
            </p>
          </div>
          <div className="invoices-hero-actions">
            <Link to="/dashboard?tab=money" className="invoices-btn invoices-btn-primary">
              <CreditCard size={16} />
              {t('invoices.moneyDashboard')}
            </Link>
            <button type="button" className="invoices-btn" onClick={loadInvoices} disabled={loading} data-track="ui.f6cb26e4c5.1">
              <RefreshCw size={16} />
              {t('invoices.refresh')}
            </button>
          </div>
        </header>

        <div className="invoices-view-tabs" role="tablist" aria-label={t('invoices.viewTabsAria')}>
          {[
            { key: 'all', label: t('invoices.viewAll') },
            { key: 'issued', label: t('invoices.viewIssued') },
            { key: 'received', label: t('invoices.viewReceived') },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={view === tab.key}
              className={`invoices-view-tab${view === tab.key ? ' active' : ''}`}
              onClick={() => {
                setView(tab.key);
                const next = new URLSearchParams(searchParams);
                next.set('view', tab.key);
                setSearchParams(next, { replace: true });
              }} data-track="ui.f6cb26e4c5.2"
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isHelper && view === 'issued' && (
          <HelperStripeConnectBanner className="invoices-stripe-issuer-banner" />
        )}

        <section className="invoices-stats" aria-label={t('invoices.summaryAriaLabel')}>
          <SummaryCard label={t('invoices.totalInvoiceValue')} value={centsToMoney(stats.total, language)} icon={FileText} />
          <SummaryCard label={t('invoices.statusPaid')} value={centsToMoney(stats.paid, language)} icon={CheckCircle2} tone="success" />
          <SummaryCard label={t('invoices.statusOutstanding')} value={centsToMoney(stats.outstanding, language)} icon={CalendarClock} tone="warn" />
          <SummaryCard label={t('invoices.statusOverdue')} value={String(stats.overdueCount)} icon={ShieldCheck} tone={stats.overdueCount > 0 ? 'danger' : 'neutral'} />
        </section>

        {loading ? (
          <div className="invoices-loading">
            <div className="invoices-loading-icon">
              <FileText size={24} />
            </div>
            <p>{t('common.loading') || 'Loading...'}</p>
          </div>
        ) : invoices.length > 0 ? (
          <section className="invoices-panel" aria-label={t('invoices.listAriaLabel')}>
            <div className="invoices-panel-header">
              <div>
                <h2>{t('invoices.activityTitle')}</h2>
                <p>{t('invoices.activityDescription')}</p>
              </div>
              <span>{t('invoices.recordCount', { count: invoices.length, defaultValue: '{{count}} record' })}</span>
            </div>

            <div className="invoices-table">
              <div className="invoices-table-head">
                <span>{t('invoices.invoiceLabel')}</span>
                <span>{t('invoices.date')}</span>
                <span>{t('invoices.amount')}</span>
                <span>{t('invoices.status')}</span>
                <span>{t('invoices.due')}</span>
                <span>{t('invoices.actions')}</span>
              </div>
              {invoices.map((invoice) => (
                <article key={`${invoice.invoice_kind || 'business'}-${invoice.id}`} className="invoices-row">
                  <div>
                    <strong>{invoice.invoice_number || t('invoices.invoiceIdFallback', { id: invoice.id, defaultValue: 'Invoice {{id}}' })}</strong>
                    <small>
                      {invoice.perspective === 'received'
                        ? (invoice.business_name || t('invoices.fromBusinessFallback'))
                        : (invoice.customer_name || invoice.client_name || t('invoices.customerFallback'))}
                    </small>
                  </div>
                  <span>{formatDate(invoiceDate(invoice), language, notSetText)}</span>
                  <span className="invoices-amount">{centsToMoney(invoiceAmount(invoice), language)}</span>
                  <span className={`invoices-status invoices-status-${invoice.status || 'draft'}`}>
                    {statusLabel(invoice.status, t)}
                  </span>
                  <span>{formatDate(invoiceDueDate(invoice), language, notSetText)}</span>
                  <div className="invoices-row-actions">
                    <button
                      type="button"
                      onClick={() => setSelectedInvoice(invoice)}
                      title={t('invoices.view') || 'View'}
                      aria-label={t('invoices.viewAriaLabel', { invoice: invoice.invoice_number || t('invoices.invoiceGeneric'), defaultValue: 'View {{invoice}}' })} data-track="ui.f6cb26e4c5.3"
                    >
                      <Eye size={16} />
                    </button>
                    {invoice.perspective === 'received' && invoice.status !== 'paid' && (
                      invoice.invoice_kind === 'tool_rental' ? (
                        invoice.detail_href ? (
                          <Link
                            to={invoice.detail_href}
                            className="invoices-pay-link"
                            title={t('invoices.openToolRentalInvoice')}
                          >
                            <Wrench size={16} />
                          </Link>
                        ) : null
                      ) : (
                        // D-2823: authenticated payer opens the in-app
                        // detail/pay modal; no public bearer link is
                        // read back into the inbox.
                        <button
                          type="button"
                          onClick={() => setSelectedInvoice(invoice)}
                          className="invoices-pay-link"
                          title={t('invoices.viewAndPay')}
                          aria-label={t('invoices.viewAndPay')} data-track="ui.f6cb26e4c5.8"
                        >
                          <CreditCard size={16} />
                        </button>
                      )
                    )}
                    {invoice.perspective !== 'received' && invoice.invoice_kind !== 'tool_rental' ? (
                      <button
                        type="button"
                        onClick={() => handleResendEmail(invoice.id)}
                        disabled={resendingEmail === invoice.id}
                        title={t('invoices.resendEmail') || 'Resend Email'}
                        aria-label={t('invoices.resendAriaLabel', { invoice: invoice.invoice_number || t('invoices.invoiceGeneric'), defaultValue: 'Resend {{invoice}}' })} data-track="ui.f6cb26e4c5.4"
                      >
                        <Mail size={16} />
                      </button>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : (
          <EmptyInvoices isHelper={isHelper} />
        )}

        <section className="invoices-guide" aria-label={t('invoices.guideAriaLabel')}>
          <div>
            <h2>{t('invoices.guideTitle')}</h2>
            <p>{t('invoices.guideDescription')}</p>
          </div>
          <div className="invoices-guide-grid">
            <GuideItem icon={Briefcase} title={t('invoices.guideServiceTitle')} text={t('invoices.guideServiceText')} />
            <GuideItem icon={Wrench} title={t('invoices.guideToolTitle')} text={t('invoices.guideToolText')} />
            <GuideItem icon={Sparkles} title={t('invoices.guideConsultingTitle')} text={t('invoices.guideConsultingText')} />
            <GuideItem icon={PackageSearch} title={t('invoices.guideBusinessTitle')} text={t('invoices.guideBusinessText')} />
          </div>
        </section>

        {selectedInvoice && (
          <InvoiceDetailModal
            invoice={selectedInvoice}
            language={language}
            notSetText={notSetText}
            notListedText={notListedText}
            resending={resendingEmail === selectedInvoice.id}
            onClose={() => {
              setSelectedInvoice(null);
              loadInvoices(view);
            }}
            onResend={() => handleResendEmail(selectedInvoice.id)}
            onPaid={handleInvoicePaid}
          />
        )}
      </div>
    </PageShell>
  );
}

function SummaryCard({ label, value, icon: Icon, tone = 'neutral' }) {
  return (
    <div className={`invoices-summary-card tone-${tone}`}>
      <div className="invoices-summary-icon">
        <Icon size={18} />
      </div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EmptyInvoices({ isHelper }) {
  const { t } = useTranslation();
  return (
    <section className="invoices-empty">
      <div className="invoices-empty-main">
        <div className="invoices-empty-icon">
          <FileText size={34} />
        </div>
        <p className="invoices-empty-kicker">{t('invoices.noInvoices')}</p>
        <h2>{t('invoices.emptyTitle')}</h2>
        <p>{t('invoices.emptyDescription')}</p>
        <div className="invoices-empty-actions">
          {isHelper ? (
            <Link to="/dashboard?tab=invoices" className="invoices-btn invoices-btn-primary">
              {t('invoices.createInvoice')}
              <ArrowRight size={16} />
            </Link>
          ) : (
            <Link to="/consulting-intake" className="invoices-btn invoices-btn-primary">
              {t('invoices.exploreConsulting')}
              <ArrowRight size={16} />
            </Link>
          )}
          <Link to="/tool-rentals" className="invoices-btn">
            {t('invoices.browseToolRentals')}
          </Link>
          <Link to="/features#payments" className="invoices-btn">
            {t('invoices.learnPayments')}
          </Link>
        </div>
      </div>

      <div className="invoices-empty-side">
        <h3>{t('invoices.emptySideTitle')}</h3>
        <ul>
          <li>{t('invoices.emptyBullet1')}</li>
          <li>{t('invoices.emptyBullet2')}</li>
          <li>{t('invoices.emptyBullet3')}</li>
          <li>{t('invoices.emptyBullet4')}</li>
        </ul>
      </div>
    </section>
  );
}

function GuideItem({ icon: Icon, title, text }) {
  return (
    <div className="invoices-guide-item">
      <Icon size={18} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

function InvoiceDetailModal({ invoice, language, notSetText, notListedText, resending, onClose, onResend, onPaid }) {
  const { t } = useTranslation();
  const payableBusiness =
    invoice.perspective === 'received'
    && invoice.invoice_kind === 'business'
    && !['paid', 'cancelled', 'draft'].includes(String(invoice.status || '').toLowerCase());
  const payInvoiceId = invoice.source_id != null ? String(invoice.source_id) : String(invoice.id);
  return (
    <div className="invoices-modal-overlay" onClick={onClose}>
      <div className="invoices-modal" onClick={(event) => event.stopPropagation()}>
        <div className="invoices-modal-header">
          <div>
            <p>{t('invoices.detailsTitle')}</p>
            <h2>{invoice.invoice_number || t('invoices.invoiceIdFallback', { id: invoice.id, defaultValue: 'Invoice {{id}}' })}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label={t('invoices.closeDetails')} data-track="ui.f6cb26e4c5.5">
            <X size={18} />
          </button>
        </div>

        <div className="invoices-modal-total">
          <span>{t('invoices.amount')}</span>
          <strong>{centsToMoney(invoiceAmount(invoice), language)}</strong>
          <em className={`invoices-status invoices-status-${invoice.status || 'draft'}`}>
            {statusLabel(invoice.status, t)}
          </em>
        </div>

        <div className="invoices-modal-grid">
          <Detail label={t('invoices.issuedDate')} value={formatDate(invoiceDate(invoice), language, notSetText)} />
          <Detail label={t('invoices.dueDate')} value={formatDate(invoiceDueDate(invoice), language, notSetText)} />
          {invoice.paid_at && <Detail label={t('invoices.paidDate')} value={formatDate(invoice.paid_at, language, notSetText)} />}
          <Detail label={t('invoices.customerName')} value={invoice.customer_name || invoice.client_name || notListedText} />
          <Detail label={t('invoices.consultant')} value={invoice.consultant_name || notListedText} />
          <Detail label={t('invoices.status')} value={statusLabel(invoice.status, t)} />
        </div>

        {payableBusiness && (
          <>
            <InvoiceStripeCardPay
              invoiceId={payInvoiceId}
              balanceCents={invoiceBalanceCents(invoice)}
              onPaid={onPaid}
              className="invoices-modal-stripe-pay"
            />
            <InvoiceOxsteedCreditPay
              invoiceId={payInvoiceId}
              balanceCents={invoiceBalanceCents(invoice)}
              onPaid={onPaid}
              className="invoices-modal-credit-pay"
            />
          </>
        )}

        <div className="invoices-modal-footer">
          <button type="button" className="invoices-btn invoices-btn-primary" onClick={onResend} disabled={resending} data-track="ui.f6cb26e4c5.6">
            <Mail size={16} />
            {resending ? t('invoices.sending') : t('invoices.resendEmail')}
          </button>
          <button type="button" className="invoices-btn" onClick={onClose} data-track="ui.f6cb26e4c5.7">
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Detail({ label, value }) {
  return (
    <div className="invoices-detail">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

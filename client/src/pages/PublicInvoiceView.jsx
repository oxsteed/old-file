import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  FileText,
  Mail,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import InvoiceOxsteedCreditPay from '../components/invoices/InvoiceOxsteedCreditPay';
import InvoiceStripeCardPay from '../components/invoices/InvoiceStripeCardPay';
import '../styles/PublicInvoiceView.css';
import { formatDate } from '../lib/format';
import {normalizeCurrency,currencyExponent,toMinor} from '../shared/money.js';
import '../styles/CreditCustomerExperience.css';
import '../styles/CreditPaymentPages.css';

function parseLineItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getStatusLabel(status, t) {
  const normalized = String(status || '').toLowerCase();
  if(!normalized)return '—';
  return t(`publicInvoice.statusLabels.${normalized}`, {
    defaultValue: normalized.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
  });
}

function getWebsiteHref(url) {
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function storageMinor(value){
  if((typeof value!=='number'&&typeof value!=='string')||!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim()))return null;
  return toMinor(String(value),'USD');
}
function invoiceMoney(value,currency,language,negative=false){
  if(value===null||!Number.isFinite(value)||!currency)return '—';
  // Invoices store major amounts to two decimal places, even for currencies
  // whose normal display exponent differs. Never silently round a recorded
  // fractional yen to zero; show the recorded precision when needed.
  const exponent=currencyExponent(currency);
  const precision=exponent===0&&!Number.isInteger(value)?2:exponent;
  try{return new Intl.NumberFormat(language,{style:'currency',currency,minimumFractionDigits:precision,maximumFractionDigits:Math.max(precision,Math.min(6,String(value).split('.')[1]?.length||0))}).format(negative?-value:value);}
  catch{return '—';}
}
function invoiceDate(value,language,fallback){
  return formatDate(value,{locale:language,fallback,...(/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?{timeZone:'UTC'}:{})});
}
function numeric(value){
  if(value===null||value===undefined||!['number','string'].includes(typeof value)||!/^\d+(?:\.\d+)?$/.test(String(value).trim()))return null;
  const n=Number(value);return Number.isFinite(n)?n:null;
}
function PublicInvoiceView() {
  const {token}=useParams();
  const {user,loading:authLoading}=useAuth();
  return <PublicInvoiceContent key={JSON.stringify([token,user?.id||'guest'])} token={token} user={user} authLoading={authLoading}/>;
}
function PublicInvoiceContent({token,user,authLoading}){
  const { t,i18n } = useTranslation();
  const location = useLocation();

  const [invoice, setInvoice] = useState(null);
  const [business, setBusiness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let isMounted = true;

    async function loadInvoice() {
      try {
        setLoading(true);setError(null);setInvoice(null);setBusiness(null);
        const response = await api.get(`/businesses/invoices/public/${token}`);
        if (!isMounted) return;
        if(!response.data?.invoice?.id)throw new Error('Invalid invoice response');
        setInvoice(response.data.invoice);
        setBusiness(response.data.business);
        setError(null);
      } catch (err) {
        if (!isMounted) return;
        setError(err?.response?.status===404?'notFound':'unavailable');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadInvoice();
    return () => {
      isMounted = false;
    };
  }, [token, reloadKey]);

  const lineItems = useMemo(() => parseLineItems(invoice?.line_items), [invoice]);
  const currency=normalizeCurrency(invoice?.currency_code);
  const money=(value,negative=false)=>invoiceMoney(value,currency,i18n.language,negative);
  const storedMoney=value=>value===null?null:value/100;
  const subtotal=storageMinor(invoice?.subtotal);
  const taxAmount=storageMinor(invoice?.tax_amount);
  const total=storageMinor(invoice?.total);
  const amountPaid=storageMinor(invoice?.amount_paid);
  const balanceDueCents=total===null||amountPaid===null?null:Math.max(total-amountPaid,0);
  const balanceDue=storedMoney(balanceDueCents);
  const status=String(invoice?.status||'').toLowerCase();
  const isPaid=status==='paid';
  const payable=['sent','partial','overdue'].includes(status);
  const canTryOnline=currency==='USD'&&payable&&balanceDueCents>0;
  const canTryCreditPay=user&&canTryOnline;
  const websiteHref = getWebsiteHref(business?.website);

  if (loading) {
    return (
      <div className="piv-page credit-customer-experience">
        <PageMeta title={t('publicInvoice.loadingTitle')} noIndex />
        <div className="piv-state-card" role="status">
          <div className="piv-loader" aria-hidden="true" />
          <p>{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  if (error || !invoice) {
    return (
      <div className="piv-page credit-customer-experience">
        <PageMeta title={t('publicInvoice.unavailableTitle')} noIndex />
        <div className="piv-state-card piv-state-card-error">
          <AlertCircle size={34} aria-hidden="true" />
          <h1>{t(error==='notFound'?'common.notFound':'publicInvoice.unavailableTitle')}</h1>
          <p>
            {error==='notFound'?<>{t('publicInvoice.notFound')} {t('publicInvoice.errorBody')}</>:t('publicInvoice.loadUnavailable')}
          </p>
          <div className="piv-state-actions">
            {error!=='notFound'&&<button type="button" className="piv-button piv-button-primary" onClick={()=>setReloadKey(k=>k+1)} data-track="ui.cdc6e7bd9b.3">{t('common.retry')}</button>}
            <Link to="/" className="piv-button piv-button-primary">
              <ArrowLeft size={16} aria-hidden="true" />
              {t('common.backHome')}
            </Link>
            <Link to="/support/escalation" className="piv-button piv-button-secondary">
              {t('supportWidget.talkToHuman')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="piv-page credit-customer-experience">
      <PageMeta
        title={`${invoice.invoice_number || t('publicInvoice.invoice')} ${t('publicInvoice.from')} ${business?.business_name || 'OxSteed'}`}
        description={t('publicInvoice.metaDescription')}
        noIndex
      />

      <main className="piv-container">
        <Link to="/" className="piv-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          OxSteed
        </Link>

        <section className="piv-hero" aria-labelledby="invoice-title">
          <div className="piv-business-block">
            {business?.logo_url ? (
              <img src={business.logo_url} alt={business.business_name} className="piv-logo" />
            ) : (
              <div className="piv-logo-fallback" aria-hidden="true">
                <FileText size={28} />
              </div>
            )}
            <div>
              <div className="piv-eyebrow">
                <ShieldCheck size={16} aria-hidden="true" />
                {t('publicInvoice.secureInvoice')}
              </div>
              <h1 id="invoice-title">{business?.business_name || t('publicInvoice.oxsteedInvoice')}</h1>
              <div className="piv-business-meta">
                {business?.phone && <span>{business.phone}</span>}
                {websiteHref && (
                  <a href={websiteHref} target="_blank" rel="noopener noreferrer" data-track="ui.cdc6e7bd9b.1">
                    {business.website}
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="piv-amount-card">
            <span className={`piv-status piv-status-${status}`}>{getStatusLabel(status, t)}</span>
            <p>{t('publicInvoice.balanceDue')}</p>
            <strong>{money(balanceDue)}</strong>
            <small>{t('publicInvoice.invoiceNumber')} {invoice.invoice_number || t('publicInvoice.numberPending')}</small>
          </div>
        </section>

        <div className="piv-layout">
          <section className="piv-panel piv-invoice-panel" aria-label={t('publicInvoice.invoiceDetails')}>
            <div className="piv-details-grid">
              <div>
                <span>{t('publicInvoice.invoiceNumber')}</span>
                <strong>{invoice.invoice_number || t('publicInvoice.notAssigned')}</strong>
              </div>
              <div>
                <span>{t('publicInvoice.issued')}</span>
                <strong>{invoiceDate(invoice.issue_date,i18n.language,t('publicInvoice.notSet'))}</strong>
              </div>
              <div>
                <span>{t('publicInvoice.due')}</span>
                <strong>{invoiceDate(invoice.due_date,i18n.language,t('publicInvoice.notSet'))}</strong>
              </div>
              <div>
                <span>{t('publicInvoice.status')}</span>
                <strong>{getStatusLabel(status, t)}</strong>
              </div>
            </div>

            <div className="piv-bill-to">
              <span>{t('publicInvoice.billTo')}</span>
              <strong>{invoice.client_name || t('publicInvoice.customer')}</strong>
              {invoice.client_company && <p>{invoice.client_company}</p>}
              {invoice.client_email && <p>{invoice.client_email}</p>}
            </div>

            <div className="piv-table-wrap">
              <table className="piv-line-items" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">{t('publicInvoice.description')}</th>
                    <th scope="col" role="columnheader">{t('publicInvoice.quantity')}</th>
                    <th scope="col" role="columnheader">{t('publicInvoice.unitPrice')}</th>
                    <th scope="col" role="columnheader">{t('publicInvoice.amount')}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {lineItems.length ? (
                    lineItems.map((item, idx) => {
                      const quantity=numeric(item.quantity);
                      const unitPrice=numeric(item.unit_price);
                      const lineType=String(item.type??item.kind??'item').toLowerCase();
                      const lineAmount=quantity===null||unitPrice===null?null:Math.round(quantity*unitPrice*100)/100;
                      return (
                        <tr role="row" key={`${item.description || 'line'}-${idx}`}>
                          <td role="cell" data-label={t('publicInvoice.description')}>{item.description || t('publicInvoice.service')}{lineType==='discount'||lineType==='fee'?<small className="piv-line-type">{t(lineType==='discount'?'businessHub.lineItemTypeDiscount':'businessHub.lineItemTypeFee')}</small>:null}</td>
                          <td role="cell" data-label={t('publicInvoice.quantity')}>{quantity===null?'—':new Intl.NumberFormat(i18n.language,{maximumFractionDigits:6}).format(quantity)}</td>
                          <td role="cell" data-label={t('publicInvoice.unitPrice')}>{money(unitPrice)}</td>
                          <td role="cell" data-label={t('publicInvoice.amount')}>{money(lineAmount,lineType==='discount')}</td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr role="row">
                      <td role="cell" colSpan="4" className="piv-empty-line">
                        {t('publicInvoice.lineItemsUnavailable')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="piv-totals">
              <div>
                <span>{t('publicInvoice.subtotal')}</span>
                <strong>{money(storedMoney(subtotal))}</strong>
              </div>
              {(taxAmount===null||taxAmount>0) && (
                <div>
                  <span>{t('publicInvoice.tax', { rate: invoice.invoice_tax_rate ?? '—' })}</span>
                  <strong>{money(storedMoney(taxAmount))}</strong>
                </div>
              )}
              {(amountPaid===null||amountPaid>0) && (
                <div>
                  <span>{t('publicInvoice.amountPaid')}</span>
                  <strong>{money(storedMoney(amountPaid))}</strong>
                </div>
              )}
              <div className="piv-total-due">
                <span>{t('publicInvoice.totalDue')}</span>
                <strong>{money(balanceDue)}</strong>
              </div>
            </div>

            {invoice.notes && (
              <div className="piv-notes">
                <span>{t('publicInvoice.notesFrom', { business: business?.business_name || t('publicInvoice.fallbackBusiness') })}</span>
                <p>{invoice.notes}</p>
              </div>
            )}
          </section>

          <aside className="piv-side">
            <section className="piv-panel piv-action-card">
              {isPaid ? (
                <>
                  <CheckCircle2 size={34} aria-hidden="true" />
                  <h2>{t('publicInvoice.paymentReceivedTitle')}</h2>
                  <p>{t('publicInvoice.paymentReceivedBody')}</p>
                </>
              ) : !payable ? (<><AlertCircle size={34} aria-hidden="true"/><h2>{t('publicInvoice.status')}</h2><p>{getStatusLabel(status,t)}</p></>) : (
                <>
                  <Mail size={34} aria-hidden="true" />
                  <h2>{t('publicInvoice.payOfflineTitle')}</h2>
                  <p>{t('publicInvoice.payOfflineBody', {
                    business: business?.business_name || t('publicInvoice.fallbackBusiness'),
                    defaultValue: 'Use the payment method you agreed with {{business}} (bank transfer, cash, or other).',
                  })}</p>
                  {user && !authLoading && canTryOnline && invoice?.id ? (
                    <InvoiceStripeCardPay
                      key={String(invoice.id)+':'+balanceDueCents}
                      invoiceId={String(invoice.id)}
                      balanceCents={balanceDueCents}
                      onPaid={() => setReloadKey((key) => key + 1)}
                      className="piv-stripe-card-pay"
                    />
                  ) : null}
                  {canTryCreditPay && !authLoading && invoice?.id ? (
                    <InvoiceOxsteedCreditPay
                      key={String(invoice.id)+':'+balanceDueCents}
                      invoiceId={String(invoice.id)}
                      balanceCents={balanceDueCents}
                      onPaid={() => setReloadKey((key) => key + 1)}
                    />
                  ) : !authLoading && !user && canTryOnline ? (
                    <p className="piv-credit-signin"><Link to="/login" state={{ from: { pathname: location.pathname, search: location.search, hash: location.hash } }} className="piv-button piv-button-secondary">{t('publicInvoice.loginToPayCredit')}</Link></p>
                  ) : null}
                </>
              )}
            </section>

            <section className="piv-panel piv-trust-card">
              <h2>{t('publicInvoice.whatNext')}</h2>
              <div className="piv-trust-item">
                <Lock size={18} aria-hidden="true" />
                <p>{t('publicInvoice.secureInvoice')}</p>
              </div>
              <div className="piv-trust-item">
                <Clock3 size={18} aria-hidden="true" />
                <p>{t('publicInvoice.trustReceipts')}</p>
              </div>
              <div className="piv-trust-item">
                <ShieldCheck size={18} aria-hidden="true" />
                <p>{t('publicInvoice.trustSupport')}</p>
              </div>
            </section>

            <section className="piv-panel piv-question-card">
              <h2>{t('publicInvoice.needClarity')}</h2>
              <p>{t('publicInvoice.clarityBody', { business: business?.business_name || t('publicInvoice.fallbackBusiness') })}</p>
              {business?.phone && <a href={`tel:${business.phone}`} data-track="ui.cdc6e7bd9b.2">{business.phone}</a>}
            </section>
          </aside>
        </div>

        <footer className="piv-footer">
          <span>&copy; {new Date().getFullYear()} {business?.business_name || 'OxSteed'}.</span>
          <span>{t('publicInvoice.poweredBy')}</span>
        </footer>
      </main>
    </div>
  );
}

export default PublicInvoiceView;

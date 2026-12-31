import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import PrintedCredit from '../components/credit/PrintedCredit';
import { useAuth } from '../hooks/useAuth';
import useAccessProjection, { ACCESS_PROJECTION_STATES, notifyAccessChanged } from '../hooks/useAccessProjection';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import { exactMajorToMinor, exactMinorMoney, scopedCreditKey, sessionCurrent } from './creditQrSurface';
import {
  AlertCircle,
  BadgeDollarSign,
  Check,
  Copy,
  Download,
  Link2,
  Loader2,
  Plus,
  Printer,
  QrCode,
  Trash2,
  Wallet,
} from 'lucide-react';
import QRCodeStyling from 'qr-code-styling';
import api from '../api/axios';
import toast from 'react-hot-toast';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import usePayments from '../hooks/usePayments';
import './QrPaySetupPage.css';
import '../styles/CreditCustomerExperience.css';
import './CreditQrSurface.css';

const MAX_LABEL_LENGTH = 80;
const MIN_AMOUNT_CENTS = 600; // $6
const MAX_AMOUNT_CENTS = 10_000_000; // $100,000

const formatMoney=exactMinorMoney;

function QrPreview({ payUrl, size = 180 }) {
  const ref = useRef(null);
  const instanceRef = useRef(null);

  useEffect(() => {
    if (!ref.current || !payUrl) return undefined;
    const qr = new QRCodeStyling({
      width: size,
      height: size,
      data: payUrl,
      margin: 8,
      qrOptions: { errorCorrectionLevel: 'M' },
      dotsOptions: { color: '#0f172a', type: 'rounded' },
      cornersSquareOptions: { color: '#0f172a', type: 'extra-rounded' },
      cornersDotOptions: { color: '#0f172a', type: 'dot' },
      backgroundOptions: { color: '#ffffff' },
    });
    instanceRef.current = qr;
    ref.current.innerHTML = '';
    qr.append(ref.current);
    return () => {
      instanceRef.current = null;
      if (ref.current) ref.current.innerHTML = '';
    };
  }, [payUrl, size]);

  return <div ref={ref} className="qrp-qr" aria-hidden="true" />;
}

async function downloadQrPng(payUrl, label, isCurrent = () => true) {
  const qr = new QRCodeStyling({
    width: 640,
    height: 640,
    data: payUrl,
    margin: 16,
    qrOptions: { errorCorrectionLevel: 'M' },
    dotsOptions: { color: '#0f172a', type: 'rounded' },
    backgroundOptions: { color: '#ffffff' },
  });
  const blob = await qr.getRawData('png');
  if (!blob || !blob.size) throw new Error('empty qr');
  if(!isCurrent())return;
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safe = (label || 'qr-payment').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'qr-payment';
  link.href = objectUrl;
  link.download = `oxsteed-pay-${safe}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}

export default function QrPaySetupPage() {
  const {user}=useAuth();
  return <QrPaySetupBody key={scopedCreditKey(user)} user={user}/>;
}
function QrPaySetupBody({user}) {
  const { t, i18n } = useTranslation();
  // Status belongs to the account, not the translation function identity.
  // Keep messages current without refetching or unmounting the active form.
  const translateRef = useRef(t);
  translateRef.current = t;
  const { fetchConnectStatus, createConnectAccount } = usePayments();
  const projection=useAccessProjection(user);
  const readyProjection=projection?.status===ACCESS_PROJECTION_STATES.ready;
  const [accessDenied,setAccessDenied]=useState(false);
  // The projection describes held access; the server still verifies effective
  // activation and canonical ownership on creation/reactivation.
  const heldAccess=Boolean(['admin','super_admin'].includes(user?.role) || (readyProjection&&(projection.access?.personal?.includes('helper.offer_services')||projection.access?.organizations?.some(o=>o.role==='owner'))));
  const accessKnownMissing=accessDenied||(readyProjection&&!heldAccess);
  const accessPending=!['admin','super_admin'].includes(user?.role)&&!readyProjection&&projection?.status!==ACCESS_PROJECTION_STATES.rollback;
  const canAttemptCreation=!accessKnownMissing&&!accessPending;
  const epoch=useRef(currentAuthEpoch()).current;
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;}},[]);
  const current=()=>alive.current&&sessionCurrent(epoch);
  const onboardingReturn=useRef(new URLSearchParams(window.location.search).get('onboarding')==='complete');
  const statusSequence=useRef(0),codeSequence=useRef(0),mutationLock=useRef(false);
  const [mutating,setMutating]=useState(false);

  const [connectState, setConnectState] = useState('loading'); // loading | ready | blocked | error
  const [connecting, setConnecting] = useState(false);
  const [codes, setCodes] = useState([]);
  const [codesLoading, setCodesLoading] = useState(true);
  const [codesError, setCodesError] = useState(false);

  const [label, setLabel] = useState('');
  const [currency,setCurrency]=useState('USD');
  const [htgEnabled,setHtgEnabled]=useState(false);
  const [amountMode, setAmountMode] = useState('open'); // open | fixed
  const [amountDollars, setAmountDollars] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [highlightId, setHighlightId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [printCode, setPrintCode] = useState(null);
  const cardRefs = useRef({});

  const loadStatus = useCallback(async () => {
    const seq=++statusSequence.current;
    setConnectState('loading');
    try {
      const status = await fetchConnectStatus();
      if(!current()||seq!==statusSequence.current)return;
      if(!status||typeof status.connected!=='boolean')throw new Error('Connect status unavailable');
      if(status.connected&&typeof status.charges_enabled!=='boolean'&&typeof status.stripe_connect_ready!=='boolean')throw new Error('Connect charges readiness unavailable');
      const ready = Boolean(status.connected && (status.charges_enabled === true || status.stripe_connect_ready === true));
      if (ready) {
        setConnectState('ready');
        if(onboardingReturn.current){onboardingReturn.current=false;toast.success(translateRef.current('qrPay.onboardingComplete'));}
      } else if (status?.connected) {
        setConnectState('incomplete');
      } else {
        setConnectState('blocked');
      }
    } catch {
      if(current()&&seq===statusSequence.current)setConnectState('error');
    }
  }, [fetchConnectStatus]);

  const loadCodes = useCallback(async () => {
    const seq=++codeSequence.current;
    setCodesLoading(true);
    setCodesError(false);
    try {
      const { data } = await api.get('/qr-payments/codes');
      if(!Array.isArray(data?.codes))throw new Error('Codes unavailable');
      if(current()&&seq===codeSequence.current) {
        setCodes(data.codes);
        setHtgEnabled(data.htgEnabled===true);
        if(!data.htgEnabled) setCurrency('USD');
      }
    } catch {
      if(current()&&seq===codeSequence.current)setCodesError(true);
    } finally {
      if(current()&&seq===codeSequence.current)setCodesLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    // Fresh return from Stripe onboarding: confirm it and drop the param.
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('onboarding') === 'complete') {
        // Do not claim completion until the refreshed status verifies it.
        params.delete('onboarding');
        const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState(null, '', next);
      }
    } catch { /* non-fatal */ }
  }, [loadStatus]);

  useEffect(() => {
    loadCodes();
  }, [loadCodes]);

  // Print flow: render the print sheet, then print, then clean up.
  useEffect(() => {
    if (!printCode) return undefined;
    document.body.classList.add('qrp-printing');
    const timer = window.setTimeout(() => window.print(), 60);
    const cleanup = () => {
      document.body.classList.remove('qrp-printing');
      setPrintCode(null);
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    const fallback = window.setTimeout(cleanup, 5000);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(fallback);
      window.removeEventListener('afterprint', cleanup);
      document.body.classList.remove('qrp-printing');
    };
  }, [printCode]);

  const handleConnect = async () => {
    if(!current()||!canAttemptCreation||mutationLock.current)return;
    mutationLock.current=true;setConnecting(true);
    try {
      const data = await createConnectAccount('/qr-payments');
      if(!current())return;
      const url = data?.url || data?.onboarding_url;
      if (url) {
        window.location.href = url;
        return;
      }
      // Already set up: refresh status.
      await loadStatus();
    } catch {
      toast.error(t('qrPay.connectError'));
    } finally {
      mutationLock.current=false;setConnecting(false);
    }
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    if(!current()||!canAttemptCreation||connectState!=='ready'||mutationLock.current)return;
    setFormError('');
    const trimmed = label.trim();
    if (!trimmed) {
      setFormError(t('qrPay.labelRequired'));
      return;
    }
    let amountCents = null;
    if (amountMode === 'fixed') {
      amountCents=exactMajorToMinor(amountDollars,currency);
      if (amountCents == null || amountCents < MIN_AMOUNT_CENTS || amountCents > MAX_AMOUNT_CENTS) {
        setFormError(t('qrPay.amountRange',{min:formatMoney(MIN_AMOUNT_CENTS,currency,i18n.language),max:formatMoney(MAX_AMOUNT_CENTS,currency,i18n.language)}));
        return;
      }
    }
    mutationLock.current=true;setCreating(true);
    try {
      const { data } = await api.post('/qr-payments/codes', {
        label: trimmed.slice(0, MAX_LABEL_LENGTH), currency,
        ...(amountCents != null ? { amount_cents: amountCents } : {}),
      });
      const created = data?.code || data;
      if(!current())return;
      if(!created?.id||!created.pay_url)throw new Error('Code unavailable');
      ++codeSequence.current;
      setCodes((prev) => [created, ...prev]);
      loadCodes();
      setLabel('');
      setAmountDollars('');
      setAmountMode('open');
      setHighlightId(created?.id ?? null);
      toast.success(t('qrPay.createSuccess'));
      window.setTimeout(() => {
        const el = created?.id != null ? cardRefs.current[created.id] : null;
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    } catch (err) {
      if(err.response?.data?.code==='access_required'){setAccessDenied(true);setFormError(t('qrPay.accessRequired'));}
      else if(err.response?.data?.code==='connect_required'){await loadStatus();setFormError(t('qrPay.createError'));}
      else setFormError(t('qrPay.createError'));
    } finally {
      mutationLock.current=false;setCreating(false);
    }
  };

  const handleCopy = async (code) => {
    if(!current()||!code.pay_url)return;
    try {
      await navigator.clipboard.writeText(code.pay_url);
      setCopiedId(code.id);
      toast.success(t('qrPay.copied'));
      window.setTimeout(() => setCopiedId((current) => (current === code.id ? null : current)), 2000);
    } catch {
      toast.error(t('qrPay.createError'));
    }
  };

  const handleDownload = async (code) => {
    if(!current()||!code.pay_url)return;
    try {
      await downloadQrPng(code.pay_url, code.label,current);
    } catch {
      toast.error(t('qrPay.createError'));
    }
  };

  const handleToggle = async (code) => {
    if(!current()||mutationLock.current||typeof code.is_active!=='boolean'||(!code.is_active&&(!canAttemptCreation||connectState!=='ready')))return;
    mutationLock.current=true;setMutating(true);
    try {
      const { data } = await api.patch(`/qr-payments/codes/${code.id}`, { is_active: !code.is_active });
      const updated = data?.code || data;
      if(!current())return;
      ++codeSequence.current;setCodesLoading(false);
      setCodes((prev) => prev.map((item) => (item.id === code.id ? { ...item, ...updated } : item)));
    } catch (err) {
      if(err.response?.data?.code==='access_required'){setAccessDenied(true);toast.error(t('qrPay.accessRequired'));}
      else toast.error(t('qrPay.toggleError'));
    } finally { mutationLock.current=false;setMutating(false); }
  };

  const handleDelete = async (code) => {
    if (!current()||mutationLock.current||!window.confirm(t('qrPay.confirmDelete'))) return;
    mutationLock.current=true;setMutating(true);
    try {
      await api.delete(`/qr-payments/codes/${code.id}`);
      if(!current())return;
      ++codeSequence.current;setCodesLoading(false);
      setCodes((prev) => prev.filter((item) => item.id !== code.id));
      toast.success(t('qrPay.deleteSuccess'));
    } catch {
      toast.error(t('qrPay.deleteError'));
    } finally {mutationLock.current=false;setMutating(false);}
  };

  const renderConnectGate = () => {
    if(accessKnownMissing||accessPending)return <section className="qrp-connect" role="status">
      <AlertCircle size={25} aria-hidden="true"/><div><h2>{t(accessKnownMissing?'qrPay.accessTitle':'qrPay.accessChecking')}</h2><p>{t(accessKnownMissing?'qrPay.accessRequired':'qrPay.accessUnknown')}</p></div>
      {accessKnownMissing?<Link className="qrp-btn qrp-btn-secondary" to="/settings/applications">{t('qrPay.accessApplications')}</Link>:<button className="qrp-btn qrp-btn-secondary" type="button" onClick={()=>{setAccessDenied(false);notifyAccessChanged();loadStatus();}} data-track-private>{t('common.retry')}</button>}
    </section>;
    if (connectState === 'loading') {
      return (
        <div className="qrp-state" role="status">
          <Loader2 className="qrp-spin" size={28} aria-hidden="true" />
          <p>{t('qrPay.loading')}</p>
        </div>
      );
    }
    if (connectState === 'error') {
      return (
        <div className="qrp-state">
          <AlertCircle size={28} aria-hidden="true" />
          <p>{t('qrPay.loadError')}</p>
          <button type="button" className="qrp-btn qrp-btn-secondary" onClick={loadStatus}>
            {t('common.retry')}
          </button>
        </div>
      );
    }
    const incomplete = connectState === 'incomplete';
    return (
      <section className="qrp-connect" aria-labelledby="qrp-connect-title">
        <span className="qrp-connect-icon" aria-hidden="true">
          <Wallet size={30} />
        </span>
        <div>
          <h2 id="qrp-connect-title">
            {incomplete
              ? t('qrPay.connectIncompleteTitle')
              : t('qrPay.connectTitle')}
          </h2>
          <p>
            {incomplete
              ? t('qrPay.connectIncompleteBody', {
                defaultValue: 'Your Stripe account is linked but card charges are not enabled yet. Continue in Stripe to finish requirements.',
              })
              : t('qrPay.connectBody')}
          </p>
        </div>
        <button
          type="button"
          className="qrp-btn qrp-btn-primary"
          onClick={handleConnect}
          disabled={connecting}
        >
          {connecting
            ? t('qrPay.connecting')
            : (incomplete
              ? t('qrPay.connectContinueCta')
              : t('qrPay.connectCta'))}
        </button>
      </section>
    );
  };

  const renderCodes = () => {
    if (codesLoading) {
      return (
        <div className="qrp-state" role="status">
          <Loader2 className="qrp-spin" size={28} aria-hidden="true" />
          <p>{t('qrPay.loading')}</p>
        </div>
      );
    }
    if (codesError) {
      return (
        <div className="qrp-state">
          <AlertCircle size={28} aria-hidden="true" />
          <p>{t('qrPay.loadError')}</p>
          <button type="button" className="qrp-btn qrp-btn-secondary" onClick={loadCodes}>
            {t('common.retry')}
          </button>
        </div>
      );
    }
    if (!codes.length) {
      return (
        <div className="qrp-state">
          <QrCode size={28} aria-hidden="true" />
          <p>{t('qrPay.codesEmpty')}</p>
        </div>
      );
    }
    return (
      <div className="qrp-grid">
        {codes.map((code) => (
          <article
            key={code.id}
            ref={(el) => { if (el) cardRefs.current[code.id] = el; else delete cardRefs.current[code.id]; }}
            className={`qrp-card${highlightId === code.id ? ' is-new' : ''}${code.is_active ? '' : ' is-inactive'}`}
            aria-label={code.label}
          >
            <div className="qrp-card-top">
              <QrPreview payUrl={code.pay_url} />
              <div className="qrp-card-meta">
                <div className="qrp-card-title-row">
                  <h3>{code.label}</h3>
                  <span className={`qrp-badge${code.is_active ? ' is-on' : ''}`}>
                    {code.is_active
                      ? t('qrPay.activeBadge')
                      : t('qrPay.inactiveBadge')}
                  </span>
                </div>
                <p className="qrp-amount">
                  {code.amount_cents != null
                    ? formatMoney(code.amount_cents, code.currency, i18n.language)
                    : t('qrPay.openAmount')}
                </p>
                <p className="qrp-stats">
                  <span>{formatMoney(code.total_received_cents, code.currency, i18n.language)} {t('qrPay.totalReceived')}</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {Number(code.succeeded_count ?? code.payment_count) === 1
                      ? t('qrPay.paymentCountOne')
                      : t('qrPay.paymentCountOther', { count: code.succeeded_count ?? code.payment_count ?? '—', defaultValue: '{{count}} payments' })}
                  </span>
                </p>
                <p className="qrp-link">
                  <Link2 size={14} aria-hidden="true" />
                  <span className="qrp-link-url">{code.pay_url}</span>
                </p>
              </div>
            </div>
            <div className="qrp-card-actions">
              <button type="button" className="qrp-btn qrp-btn-ghost qrp-btn-sm" onClick={() => handleCopy(code)}>
                {copiedId === code.id ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {t('qrPay.copyLink')}
              </button>
              <button type="button" className="qrp-btn qrp-btn-ghost qrp-btn-sm" onClick={() => handleDownload(code)}>
                <Download size={15} aria-hidden="true" />
                {t('qrPay.download')}
              </button>
              <button type="button" className="qrp-btn qrp-btn-ghost qrp-btn-sm" onClick={() => setPrintCode(code)}>
                <Printer size={15} aria-hidden="true" />
                {t('qrPay.print')}
              </button>
            </div>
            <div className="qrp-card-footer">
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(code.is_active)}
                className={`qrp-toggle${code.is_active ? ' is-on' : ''}`}
                onClick={() => handleToggle(code)}
                disabled={mutating || typeof code.is_active!=='boolean' || (!code.is_active&&(!canAttemptCreation||connectState!=='ready'))}
                aria-label={code.is_active
                  ? t('qrPay.deactivate')
                  : t('qrPay.activate')}
              >
                <span className="qrp-toggle-knob" aria-hidden="true" />
                <span className="qrp-toggle-label">
                  {code.is_active
                    ? t('qrPay.deactivate')
                    : t('qrPay.activate')}
                </span>
              </button>
              <button type="button" className="qrp-btn qrp-btn-danger-ghost qrp-btn-sm" onClick={() => handleDelete(code)} disabled={mutating}>
                <Trash2 size={15} aria-hidden="true" />
                {t('qrPay.delete')}
              </button>
            </div>
          </article>
        ))}
      </div>
    );
  };

  return (
    <PageShell>
      <PageMeta title={t('qrPay.setupTitle')} />
      <div className="qrpay-page credit-customer-experience credit-qr-surface">
        <header className="qrp-header">
          <span className="qrp-header-icon" aria-hidden="true">
            <BadgeDollarSign size={26} />
          </span>
          <div>
            <h1>{t('qrPay.setupTitle')}</h1>
            <p>{t('qrPay.setupSubtitle')}</p>
          </div>
        </header>

        <PrintedCredit initial="merchant"/>
        {!canAttemptCreation || connectState !== 'ready' ? renderConnectGate() : (
          <>
            <section className="qrp-panel" aria-labelledby="qrp-create-title">
              <h2 id="qrp-create-title">
                <Plus size={18} aria-hidden="true" />
                {t('qrPay.createTitle')}
              </h2>
              <form onSubmit={handleCreate} className="qrp-form" noValidate>
                <div className="qrp-field">
                  <label htmlFor="qrp-label">{t('qrPay.labelLabel')}</label>
                  <input
                    id="qrp-label"
                    type="text"
                    value={label}
                    maxLength={MAX_LABEL_LENGTH}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={t('qrPay.labelPlaceholder')}
                    className="qrp-input"
                  />
                </div>

                <fieldset className="qrp-field">
                  <legend>{t('qrPay.amountModeLabel')}</legend>
                  <div className="qrp-radio-cards">
                    <label className={`qrp-radio-card${amountMode === 'open' ? ' is-selected' : ''}`}>
                      <input
                        type="radio"
                        name="qrp-amount-mode"
                        value="open"
                        checked={amountMode === 'open'}
                        onChange={() => setAmountMode('open')}
                      />
                      <strong>{t('qrPay.amountOpen')}</strong>
                      <span>{t('qrPay.amountOpenHint')}</span>
                    </label>
                    <label className={`qrp-radio-card${amountMode === 'fixed' ? ' is-selected' : ''}`}>
                      <input
                        type="radio"
                        name="qrp-amount-mode"
                        value="fixed"
                        checked={amountMode === 'fixed'}
                        onChange={() => setAmountMode('fixed')}
                      />
                      <strong>{t('qrPay.amountFixed')}</strong>
                      <span>{t('qrPay.amountFixedHint')}</span>
                    </label>
                  </div>
                </fieldset>

                {htgEnabled && <label className="qrp-field">{t('qrPay.amountCurrency',{currency})}
                  <select className="qrp-input" value={currency} disabled={creating} onChange={event=>{
                    setCurrency(event.target.value);
                    setAmountDollars('');
                  }}>
                    <option value="USD">USD</option>
                    <option value="HTG">HTG</option>
                  </select>
                </label>}
                {amountMode === 'fixed' && (
                  <div className="qrp-field">
                    <label htmlFor="qrp-amount">{t('qrPay.amountCurrency',{currency})}</label>
                    <div className="qrp-amount-input">
                      <span aria-hidden="true">{currency}</span>
                      <input
                        id="qrp-amount"
                        type="number"
                        min="6"
                        max="100000"
                        step="0.01"
                        inputMode="decimal"
                        value={amountDollars}
                        onChange={(e) => setAmountDollars(e.target.value)}
                        placeholder="25.00"
                        className="qrp-input"
                      />
                    </div>
                  </div>
                )}

                {formError && (
                  <p className="qrp-form-error" role="alert">
                    <AlertCircle size={15} aria-hidden="true" />
                    {formError}
                  </p>
                )}

                <button type="submit" className="qrp-btn qrp-btn-primary" disabled={creating || mutating}>
                  {creating
                    ? t('qrPay.creating')
                    : t('qrPay.createCta')}
                </button>
              </form>
            </section>

          </>
        )}
        <section aria-labelledby="qrp-codes-title">
          <h2 id="qrp-codes-title" className="qrp-section-title">{t('qrPay.codesTitle')}</h2>
          {renderCodes()}
        </section>
      </div>

      {printCode && (
        <div className="qrp-print-sheet" aria-hidden="true">
          <h2>{printCode.label}</h2>
          <QrPreview payUrl={printCode.pay_url} size={320} />
          <p className="qrp-print-amount">
            {printCode.amount_cents != null
              ? formatMoney(printCode.amount_cents, printCode.currency, i18n.language)
              : t('qrPay.openAmount')}
          </p>
          <p className="qrp-print-hint">{t('qrPay.scanHint')}</p>
          <p className="qrp-print-url">{printCode.pay_url}</p>
        </div>
      )}
    </PageShell>
  );
}

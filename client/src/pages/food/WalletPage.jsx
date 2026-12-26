import useAppResume from '../../hooks/useAppResume';
import { useAuth } from '../../hooks/useAuth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowUpRight, RefreshCw, Store, WalletCards } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import WalletRestaurantWallets from './WalletRestaurantWallets';
import OxsteedCreditTopupPanel from '../../components/credit/OxsteedCreditTopupPanel';
import IdentityVerificationPanel from '../../components/credit/IdentityVerificationPanel';
import CreditCashoutPanel from '../../components/paymentLayers/CreditCashoutPanel';
import CreditWindDownBanner from '../../components/paymentLayers/CreditWindDownBanner';
import CreditWindDownDestinations from '../../components/paymentLayers/CreditWindDownDestinations';
import CreditWageConsentPanel from '../../components/paymentLayers/CreditWageConsentPanel';
import CreditDisclosuresPanel from '../../components/paymentLayers/CreditDisclosuresPanel';
import CreditErasurePanel from '../../components/paymentLayers/CreditErasurePanel';
import {
  getOxsteedCreditAccount,
  getOxsteedCreditAccountDetails,
  getOxsteedCreditStatus,
  listOxsteedCreditAccounts,
  getTopupCurrency,
} from '../../api/oxsteedCredit';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import './OxsteedCreditPage.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './ConsumerCreditExperience.css';

import { formatStatementMoney } from '../../lib/creditStatementFormat';
import { formatCreditDateTime } from '../../lib/creditDateTime';
import { safeCreditErrorMessage } from '../../lib/creditErrors';
import SectionLoadError from '../../components/SectionLoadError';

const recordedMinor = (value) => {
  if (value == null || (typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) ? amount : null;
};

function creditStatusLabel(value, t) {
  return {
    active: t('activeStatus'),
    suspended: t('suspendedStatus'),
    closed: t('closedStatus'),
    under_review: t('underReviewStatus'),
  }[value] || t('statusUnknown');
}

// Wallet is the overview page: one glance at every balance OxSteed holds
// for the customer. OxSteed Credit gets a summary card that links to its
// dedicated page; restaurant wallets render in full below. Ledgers are
// never merged and balances are never combined.
export default function WalletPage() {
  const { user } = useAuth();
  return <WalletPageContent key={String(user?.id || 'guest')} />;
}

function WalletPageContent() {
  const { t, i18n } = useTranslation('credit');
  const language = i18n.resolvedLanguage || i18n.language || 'en';
  const money = (value, code) => formatStatementMoney(recordedMinor(value), code, language);
  const [searchParams] = useSearchParams();
  // Group 13 Slice 4b (657): the Credit page's pending top-ups list links
  // here with ?topupId=<id>; the top-up panel loads that record.
  const initialTopupId = searchParams.get('topupId') || null;
  const [accountRecord, setAccount] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [selectedCurrency, setSelectedCurrency] = useState(null);
  const [detailsRecord, setAccountDetails] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [railStatus, setRailStatus] = useState(null);
  const [restaurantWalletCount, setRestaurantWalletCount] = useState(null);
  const [bonusBalances, setBonusBalances] = useState([]);
  const [bonusError, setBonusError] = useState(false);
  const [bonusRetry, setBonusRetry] = useState(0);
  // D-3140: secondary reads fail named per section; stale rows stay.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => (prev[section] ? { ...prev, [section]: false } : prev));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const loadRequestRef = useRef(0);
  const currencyRef = useRef(null);

  const load = useCallback(async ({ quiet = false, currencyCode } = {}) => {
    const requestId = ++loadRequestRef.current;
    const isCurrentRequest = () => requestId === loadRequestRef.current;
    if (quiet) setRefreshing(true);
    else setLoading(true);
    if (isCurrentRequest()) setLoadError(null);
    try {
      const accountsSettled = await listOxsteedCreditAccounts()
        .then((value) => ({ value, error: false }))
        .catch(() => ({ value: null, error: true }));
      if (!isCurrentRequest()) return;
      if (accountsSettled.error) markSectionError('accounts'); else clearSectionError('accounts');
      const existingAccounts = Array.isArray(accountsSettled.value) ? accountsSettled.value : [];
      let preferredCurrency = currencyCode
        || (accountsSettled.error ? currencyRef.current : null)
        || existingAccounts.find((item) => item.currencyCode === currencyRef.current)?.currencyCode
        || existingAccounts[0]?.currencyCode
        || null;
      if (!preferredCurrency) {
        const homeSettled = await getTopupCurrency()
          .then((value) => ({ value, error: false }))
          .catch(() => ({ value: null, error: true }));
        if (!isCurrentRequest()) return;
        if (homeSettled.error) markSectionError('home'); else clearSectionError('home');
        preferredCurrency = homeSettled.value?.currencyCode || null;
      }
      const settle = (promise) => promise
        .then((value) => ({ value, error: false }))
        .catch(() => ({ value: null, error: true }));
      const [accountSettled, railSettled] = await Promise.all([
        preferredCurrency ? settle(getOxsteedCreditAccount({ currencyCode: preferredCurrency })) : Promise.resolve({ value: null, error: false }),
        settle(getOxsteedCreditStatus()),
      ]);
      if (!isCurrentRequest()) return;
      const accountMismatch = accountSettled.value && accountSettled.value.currencyCode !== preferredCurrency;
      if (accountSettled.error || accountMismatch) markSectionError('account'); else clearSectionError('account');
      if (railSettled.error) markSectionError('rail'); else clearSectionError('rail');
      if (!accountsSettled.error) setAccounts(Array.isArray(existingAccounts) ? existingAccounts : []);
      currencyRef.current = preferredCurrency;
      setSelectedCurrency(preferredCurrency);
      // Stale account and rail status stay visible under the warning;
      // a failed read never renders as a zero balance, an active
      // account, or an enabled rail.
      if (!accountSettled.error && !accountMismatch) setAccount(accountSettled.value);
      if (!railSettled.error) setRailStatus(railSettled.value);
      if (preferredCurrency) getOxsteedCreditAccountDetails({ currencyCode: preferredCurrency }).then((details) => {
        if (!isCurrentRequest()) return;
        if (details && details.currencyCode !== preferredCurrency) { markSectionError('details'); return; }
        setAccountDetails(details); clearSectionError('details');
      }).catch(() => { if (isCurrentRequest()) markSectionError('details'); });
      else setAccountDetails(null);
    } catch (error) {
      if (isCurrentRequest()) {
        const message = safeCreditErrorMessage(error, t('errorLoad'));
        setLoadError(message);
        toast.error(message);
      }
    } finally {
      if (isCurrentRequest()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [t]);

  useEffect(() => {
    load();
    return () => { loadRequestRef.current += 1; };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    api.get('/credit-cashback/wallet')
      .then((r) => r.data)
      .then((data) => {
        if (!cancelled && data?.config?.enabled !== false) {
          setBonusBalances((data?.balances || []).filter(
            (b) => Number(b.spendableMinor) > 0 || Number(b.pendingMinor) > 0,
          ));
          setBonusError(false);
        }
      })
      .catch(() => { if (!cancelled) setBonusError(true); });
    return () => { cancelled = true; };
  }, [bonusRetry]);

  useAppResume(() => load({quiet:true}));

  const changeCurrency = (event) => {
    const currencyCode = event.target.value;
    currencyRef.current = currencyCode;
    setSelectedCurrency(currencyCode);
    setDetailsOpen(false);
    load({ quiet: true, currencyCode });
  };

  const currency = selectedCurrency;
  // A failed currency switch may preserve same-scope stale rows, but must
  // never relabel an old balance or detail record as the requested currency.
  const account = accountRecord?.currencyCode === currency ? accountRecord : null;
  const accountDetails = detailsRecord?.currencyCode === currency
    && (!account || !detailsRecord?.accountId || detailsRecord.accountId === account.accountId) ? detailsRecord : null;
  const accountStatus = account?.status || null;
  const balanceCents = recordedMinor(account?.balanceCents);
  const reservedCents = recordedMinor(account?.reservedCents);
  const availableCents = recordedMinor(account?.availableBalanceCents)
    ?? (balanceCents != null && reservedCents != null ? Math.max(0, balanceCents - reservedCents) : null);

  return (
    <>
      <PageMeta
        title={t('walletTitle')}
        description={t('walletDescription')}
        noIndex
      />
      <Navbar />
      <main className="ox-credit-page food-experience food-experience--finance cc-experience cc-wallet">
        <div className="ox-credit-shell">
          <header className="ox-credit-hero">
            <div>
              <h1>{t('walletTitle')}</h1>
              <p>{t('walletDescription')}</p>
            </div>
            <div className="ox-credit-hero-actions">
              {accounts.length > 1 && (
                <label className="ox-credit-currency-picker">{t('currency')}<select value={selectedCurrency || ''} onChange={changeCurrency} disabled={loading || refreshing}>{[...new Set(accounts.map((item) => item.currencyCode).filter(Boolean))].sort().map((code) => <option key={code} value={code}>{code}</option>)}</select></label>
              )}
              <button type="button" className="ox-credit-refresh" onClick={() => load({ quiet: true })} disabled={loading || refreshing}>
                <RefreshCw size={16} className={refreshing ? 'ox-credit-spin' : ''} /> {t('refresh')}
              </button>
            </div>
          </header>

          <CreditWindDownBanner />

          {(sectionErrors.accounts || sectionErrors.home) && <SectionLoadError compact onRetry={() => load({ quiet: true })} />}
          {sectionErrors.rail && <SectionLoadError compact onRetry={() => load({ quiet: true })} />}
          {railStatus && !railStatus.enabled && <section className="ox-credit-rail-note" role="status"><AlertCircle size={19} /><div><strong>{t('pausedTitle')}</strong><span>{t('pausedBody')}</span></div></section>}

          <section aria-label={t('balancesTitle')}>
            <div className="ox-credit-panel-heading">
              <div>
                <p className="ox-credit-eyebrow">{t('walletTitle')}</p>
                <h2>{t('balancesTitle')}</h2>
              </div>
            </div>
            <div className="ox-credit-balance-strip">
              <div className="ox-credit-balance-card cc-platform-balance">
                {loading || (refreshing && !account) ? (
                  <div className="ox-credit-loading" role="status" aria-live="polite">{t('loadingAccount')}</div>
                ) : (loadError || sectionErrors.account) && !account ? (
                  <div className="ox-credit-error-panel" role="alert"><AlertCircle size={20} /><strong>{t('errorLoad')}</strong>{loadError ? <span>{loadError}</span> : null}<SectionLoadError compact onRetry={() => load({ quiet: true })} /></div>
                ) : !account ? (
                  <p role="status" className="ox-credit-panel-copy">{t('statements.noAccounts')}</p>
                ) : (
                  <>
                    <div className="ox-credit-balance-top"><span className="ox-credit-wallet-icon"><WalletCards size={23} /></span><div><span>{t('balance')}</span><strong>{money(balanceCents, currency)}</strong></div><span className={`ox-credit-status ${accountStatus === 'active' ? 'active' : ''}`}>{creditStatusLabel(accountStatus, t)}</span></div>
                    <div className="ox-credit-balance-grid"><div><span>{t('availableToSpend')}</span><strong>{money(availableCents, currency)}</strong></div><div><span>{t('reserved')}</span><strong>{money(reservedCents, currency)}</strong></div><div><span>{t('currency')}</span><strong>{currency}</strong></div></div>
                    {account && <Link to={`/statements?statementRecord=oxsteedCredit&currency=${encodeURIComponent(currency)}`} className="ox-credit-detail-link">{t('statements.link')} <ArrowUpRight size={14} /></Link>}
                    <Link to="/oxsteed-credit" className="ox-credit-detail-link">{t('manageOxsteedCredit')} <ArrowUpRight size={14} /></Link>
                  </>
                )}
              </div>
              {bonusError && (
                <div className="ox-credit-balance-card">
                  <SectionLoadError compact onRetry={() => setBonusRetry((n) => n + 1)} />
                </div>
              )}
              {bonusBalances.length > 0 && (
                <div className="ox-credit-balance-card cc-cashback-balance">
                  {bonusBalances.map((b) => (
                    <div key={b.currencyCode}>
                      <div className="ox-credit-balance-top"><span className="ox-credit-wallet-icon"><WalletCards size={23} /></span><div><span>{t('cashback.bonusBalance')}</span><strong>{money(b.spendableMinor, b.currencyCode)} <small className="cc-currency-code">{b.currencyCode}</small></strong></div></div>
                      <p className="ox-credit-panel-copy">{t('cashback.walletSummaryLine', { pending: money(b.pendingMinor, b.currencyCode) })}</p>
                      {Number(b.negativeOffsetMinor) > 0 ? <p className="ox-credit-panel-copy">{t('cashback.negativeOffset', { amount: money(Number(b.negativeOffsetMinor), b.currencyCode) })}</p> : null}
                    </div>
                  ))}
                  <Link to="/oxsteed-credit/cashback-stations" className="ox-credit-detail-link">{t('cashback.viewCashback')} <ArrowUpRight size={14} /></Link>
                </div>
              )}
              <div className="ox-credit-balance-card ox-credit-balance-card--restaurant">
                <div className="ox-credit-balance-top"><span className="ox-credit-wallet-icon"><Store size={23} /></span><div><span>{t('restaurantWalletsTitle')}</span><strong>{restaurantWalletCount == null ? '—' : t(restaurantWalletCount === 1 ? 'walletsCount' : 'walletsCount_plural', { count: restaurantWalletCount })}</strong></div></div>
                <p className="ox-credit-panel-copy">{t('restaurantCreditCardCopy')}</p>
                <a href="#restaurant-credit" className="ox-credit-detail-link">{t('viewRestaurantCredits')} <ArrowUpRight size={14} /></a>
              </div>
            </div>
          </section>

          {sectionErrors.account && account ? <SectionLoadError compact onRetry={() => load({ quiet: true })} /> : null}
          {!loading && !refreshing && account && !sectionErrors.account && !sectionErrors.rail && railStatus?.enabled === true && accountStatus === 'active' && (
            <OxsteedCreditTopupPanel currency={currency} initialTopupId={initialTopupId} onCredited={() => load({ quiet: true })} />
          )}

          {/* P3-10-F05: identity-verification path for users blocked at tier 0. */}
          {!loading && !refreshing && account && !sectionErrors.account && !sectionErrors.rail && railStatus?.enabled === true && (
            <IdentityVerificationPanel currency={currency} />
          )}

          {sectionErrors.details && !accountDetails ? <SectionLoadError compact onRetry={() => load({ quiet: true })} /> : null}
          {accountDetails && (
            <section className="ox-credit-panel ox-credit-details-panel" aria-labelledby="wallet-details-heading">
              <button type="button" className="ox-credit-details-toggle" onClick={() => setDetailsOpen((open) => !open)} aria-expanded={detailsOpen}>
                <span id="wallet-details-heading">{t('accountDetails')}</span>
                <ArrowUpRight size={16} className={detailsOpen ? 'ox-credit-details-open' : ''} />
              </button>
              {sectionErrors.details ? <SectionLoadError compact onRetry={() => load({ quiet: true })} /> : null}
              {detailsOpen && (
                <dl className="ox-credit-details-list">
                  <div><dt>{t('lastStatementBalance')}</dt><dd>{accountDetails.lastStatement ? money(accountDetails.lastStatement.balanceCents, currency) : '—'}</dd></div>
                  <div><dt>{t('lastStatementDate')}</dt><dd>{accountDetails.lastStatement ? accountDetails.lastStatement.to : '—'}</dd></div>
                  <div><dt>{t('pendingDeposits')}</dt><dd>+{money(accountDetails.pendingDeposits.totalCents, currency)}{accountDetails.pendingDeposits.count > 0 ? ` (${accountDetails.pendingDeposits.count})` : ''}</dd></div>
                  <div><dt>{t('pendingWithdrawalsLabel')}</dt><dd>-{money(accountDetails.pendingWithdrawals.totalCents, currency)}{accountDetails.pendingWithdrawals.count > 0 ? ` (${accountDetails.pendingWithdrawals.count})` : ''}</dd></div>
                  <div><dt>{t('lastDepositAmount')}</dt><dd>{accountDetails.lastDeposit ? money(accountDetails.lastDeposit.amountCents, currency) : '—'}</dd></div>
                  <div><dt>{t('lastDepositDate')}</dt><dd>{accountDetails.lastDeposit ? formatCreditDateTime(accountDetails.lastDeposit.createdAt, '—') : '—'}</dd></div>
                </dl>
              )}
            </section>
          )}

          <WalletRestaurantWallets onWalletsLoaded={setRestaurantWalletCount} />
          {currency && <CreditDisclosuresPanel key={currency} currency={currency} />}
          {currency && <CreditWageConsentPanel standalone key={currency} currency={currency} />}
          <CreditCashoutPanel />
          <CreditWindDownDestinations />
          <CreditErasurePanel />

          <p className="ox-credit-footnote" role="note">{t('disclaimerBody')}</p>
        </div>
      </main>
      <Footer />
    </>
  );
}

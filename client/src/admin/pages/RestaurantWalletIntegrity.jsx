import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { serverErrorMessage } from '../lib/RsdPager';
import { formatCreditMinorUnits } from '../../lib/creditCurrency';
import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminOperations.css';

// The integrity endpoint can lock a wallet on failure; reconciliation is a
// restaurant-wide read. Scope results to the exact selected identifiers.
export default function RestaurantWalletIntegrity() {
  const { t, i18n } = useTranslation();
  const [restaurantId, setRestaurantId] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [integrity, setIntegrity] = useState(null);
  const [reconciliation, setReconciliation] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [lastAction, setLastAction] = useState('integrity');
  const sequence = useRef(0);
  const pending = useRef(null);
  const downloadSequence = useRef(0);
  const downloadPending = useRef(null);
  useEffect(() => () => {
    sequence.current++;
    downloadSequence.current++;
    pending.current?.abort();
    downloadPending.current?.abort();
  }, []);

  const changeScope = (setter) => (event) => {
    setter(event.target.value);
    sequence.current++;
    downloadSequence.current++;
    pending.current?.abort();
    downloadPending.current?.abort();
    setLoading(false);
    setDownloadBusy(false);
    setIntegrity(null);
    setReconciliation(null);
    setLoadError('');
    setActionError('');
    setNotice('');
    setConfirm(false);
  };
  const minorAmount = (value, currency) => {
    if (value == null || value === '' || !Number.isSafeInteger(Number(value))) return t('common.na');
    if (!/^[A-Z]{3}$/.test(String(currency || ''))) {
      return t('adminWalletIntegrity.unknownCurrency', { amount: new Intl.NumberFormat(i18n.language).format(Number(value)) });
    }
    return formatCreditMinorUnits(value, currency);
  };

  const run = async (kind) => {
    if (!restaurantId.trim()) {
      setLoadError(t('adminWalletIntegrity.restaurantRequired'));
      return;
    }
    if (kind === 'integrity' && !customerId.trim() && !customerEmail.trim()) {
      setLoadError(t('adminWalletIntegrity.customerRequired'));
      return;
    }
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const seq = ++sequence.current;
    const id = restaurantId.trim();
    setLastAction(kind);
    setLoading(true);
    setLoadError('');
    setActionError('');
    if (kind === 'integrity') setIntegrity(null);
    else setReconciliation(null);
    try {
      const params = kind === 'integrity' ? {
        ...(customerEmail.trim() ? { customerEmail: customerEmail.trim() } : {}),
        ...(customerId.trim() ? { customerId: customerId.trim() } : {}),
      } : {};
      const path = kind === 'integrity' ? 'integrity' : 'reconciliation';
      const { data } = await adminApi.get(`/admin/super/restaurant-credit/restaurants/${id}/${path}`, { signal: controller.signal, timeout: 15000, params });
      if (seq !== sequence.current || controller.signal.aborted) return;
      if (kind === 'integrity') {
        if (typeof (data?.audit?.valid ?? data?.valid) !== 'boolean') throw new Error('Incomplete integrity response');
        setIntegrity(data);
      } else {
        // Current API returns nested, currency-grouped reconciliation arrays.
        const balances = data?.accounts?.balances ?? data?.balances;
        const movements = data?.ledger?.movements ?? data?.movements;
        const variances = data?.reconciliation?.variances ?? data?.variances;
        if (![balances,movements,variances].every(Array.isArray)) throw new Error('Incomplete reconciliation response');
        if (data?.restaurant?.id != null && String(data.restaurant.id) !== id) throw new Error('Mismatched restaurant response');
        setReconciliation({ ...data, balances, movements, variances });
      }
    } catch (err) {
      if (seq !== sequence.current || controller.signal.aborted) return;
      setLoadError(serverErrorMessage(err, t('adminWalletIntegrity.loadFailed')));
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  };

  const requestIntegrity = () => {
    if (!restaurantId.trim()) { setLoadError(t('adminWalletIntegrity.restaurantRequired')); return; }
    if (!customerId.trim() && !customerEmail.trim()) { setLoadError(t('adminWalletIntegrity.customerRequired')); return; }
    setConfirm(true);
  };

  const downloadCsv = async () => {
    if (!restaurantId.trim() || !customerId.trim()) {
      setActionError(t('adminWalletIntegrity.csvRequiresCustomer'));
      return;
    }
    downloadPending.current?.abort();
    const controller = new AbortController();
    downloadPending.current = controller;
    const seq = ++downloadSequence.current;
    const restaurant = restaurantId.trim(), customer = customerId.trim();
    setDownloadBusy(true);
    setActionError('');
    setNotice('');
    try {
      const { data } = await adminApi.get(
        `/admin/super/restaurant-credit/accounts/${customer}/${restaurant}/statements.csv`,
        { signal: controller.signal, timeout: 15000, responseType: 'blob' }
      );
      if (seq !== downloadSequence.current || controller.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([data], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `restaurant-credit-${customer}-${restaurant}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      setNotice(t('adminWalletIntegrity.csvDownloaded'));
    } catch (err) {
      if (seq === downloadSequence.current && !controller.signal.aborted) setActionError(serverErrorMessage(err, t('adminWalletIntegrity.actionFailed')));
    } finally {
      if (seq === downloadSequence.current) setDownloadBusy(false);
    }
  };

  return (
    <div className="food-experience food-experience--admin restaurant-admin-operations p-6">
      <h1 className="admin-experience-heading">{t('adminWalletIntegrity.title')}</h1>
      <p className="mb-4 admin-experience-muted">{t('adminWalletIntegrity.subtitle')}</p>

      <section className="admin-experience-panel mb-4 admin-experience-stack">
        <p className="admin-experience-muted">{t('adminWalletIntegrity.reconciliationScope')}</p>
        <div className="admin-experience-filters">
          <label>{t('adminWalletIntegrity.restaurantIdPlaceholder')}<input value={restaurantId} onChange={changeScope(setRestaurantId)} inputMode="numeric" className="admin-experience-field" data-track-private /></label>
          <label>{t('adminWalletIntegrity.customerEmailPlaceholder')}<input value={customerEmail} onChange={changeScope(setCustomerEmail)} type="email" className="admin-experience-field" data-track-private /></label>
          <label>{t('adminWalletIntegrity.customerIdPlaceholder')}<input value={customerId} onChange={changeScope(setCustomerId)} className="admin-experience-field" data-track-private /></label>
        </div>
        <div className="admin-experience-toolbar">
          <button type="button" disabled={loading} onClick={requestIntegrity} className="food-button food-button--secondary">{t('adminWalletIntegrity.runIntegrity')}</button>
          <button type="button" disabled={loading} onClick={() => run('reconciliation')} className="food-button food-button--primary">{t('adminWalletIntegrity.runReconciliation')}</button>
          <button type="button" disabled={downloadBusy || !restaurantId.trim() || !customerId.trim()} onClick={downloadCsv} className="food-button food-button--secondary">{t('adminWalletIntegrity.downloadCsv')}</button>
        </div>
      </section>

      {loading && <p role="status" className="admin-experience-muted">{t('common.loading')}</p>}
      {loadError && !loading && <AdminErrorState message={loadError} onRetry={lastAction === 'integrity' ? requestIntegrity : () => run('reconciliation')} />}
      {actionError && <p role="alert" className="admin-experience-status" data-tone="error">{actionError}</p>}
      {notice && <p role="status" className="admin-experience-status" data-tone="ok">{notice}</p>}

      {integrity && (
        <section className="admin-experience-panel mb-4">
          <h2 className="admin-experience-section-title">{t('adminWalletIntegrity.integrityTitle')}</h2>
          <p className="admin-experience-status" data-tone={integrity.locked || (integrity.audit?.valid ?? integrity.valid) === false ? 'error' : 'ok'}>
            {t('adminWalletIntegrity.integrityValid', { valid: String(integrity.audit?.valid ?? integrity.valid) })}
            {integrity.locked ? ` · ${t('adminWalletIntegrity.locked')}` : ''}
          </p>
          <p className="mt-2 admin-experience-muted">
            {t('adminWalletIntegrity.issueCodes', { codes: (integrity.audit?.issueCodes || integrity.audit?.issues?.map((issue) => issue.code) || []).join(', ') || t('common.na') })}
          </p>
          {integrity.customer && <p className="mt-1 admin-experience-muted"><bdi>{integrity.customer.email}</bdi> · <bdi>{integrity.customer.id}</bdi></p>}
        </section>
      )}

      {reconciliation && (
        <section className="admin-experience-panel">
          <h2 className="admin-experience-section-title">{t('adminWalletIntegrity.reconciliationTitle')}</h2>
          <p className="admin-experience-muted mb-3"><bdi>{reconciliation.restaurant?.name || restaurantId}</bdi> {reconciliation.period?.from && reconciliation.period?.to && <> · {new Date(reconciliation.period.from).toLocaleDateString(i18n.language)} – {new Date(reconciliation.period.to).toLocaleDateString(i18n.language)}</>}</p>
          {reconciliation.balances.length > 0 || reconciliation.movements.length > 0 || reconciliation.variances.length > 0 ? (
            <div className="admin-experience-stack">
              {reconciliation.balances.map((row,index) => (
                <div key={index} className="admin-wallet-integrity-row">
                  <span>{row.currencyCode} · {t('adminWalletIntegrity.accounts', { total: row.totalAccounts, active: row.activeAccounts })}</span>
                  <strong className="admin-experience-amount"><bdi>{minorAmount(row.totalBalanceCents, row.currencyCode)}</bdi></strong>
                </div>
              ))}
              {reconciliation.movements.map((row,index) => (
                <div key={`ledger-${index}`} className="admin-wallet-integrity-row">
                  <span>{row.currencyCode} · {row.entryType} · {row.count}</span>
                  <strong className="admin-experience-amount"><bdi>{minorAmount(row.amountCents,row.currencyCode)}</bdi></strong>
                </div>
              ))}
              {reconciliation.variances.map((row,index) => (
                <div key={`variance-${index}`} className="admin-wallet-integrity-row">
                  <span>{row.currencyCode}</span>
                  <span className="admin-experience-status" data-tone={row.balanced === true ? 'ok' : row.balanced === false ? 'error' : 'info'}>
                    {row.balanced === true ? t('adminWalletIntegrity.balanced') : row.balanced === false ? t('adminWalletIntegrity.unbalanced',{debit:minorAmount(row.debitVarianceCents,row.currencyCode),refund:minorAmount(row.refundVarianceCents,row.currencyCode)}) : t('common.na')}
                  </span>
                </div>
              ))}
            </div>
          ) : <p className="admin-experience-muted">{t('adminWalletIntegrity.reconciliationEmpty')}</p>}
        </section>
      )}
      {!integrity && !reconciliation && !loading && !loadError && <p className="admin-experience-muted">{t('adminWalletIntegrity.empty')}</p>}
      {confirm && <ConfirmDialog open title={t('adminWalletIntegrity.runIntegrity')} message={t('adminWalletIntegrity.integrityConfirm')} confirmLabel={t('adminWalletIntegrity.runIntegrity')} onClose={()=>setConfirm(false)} onConfirm={async()=>{setConfirm(false);await run('integrity');}} />}
    </div>
  );
}

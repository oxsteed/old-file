import { useState } from 'react';
import { DollarSign, Edit2, Save, X, Loader2, TrendingDown } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { CURRENCY_EXPONENTS, normalizeCurrency, toMinor, fromMinor } from '../../../shared/money';
import { currentAuthEpoch, assertCurrentAuthEpoch } from '../../../api/authSessionEpoch';
import { useAuth } from '../../../hooks/useAuth';
import { regionalPricingText } from './pricing/regionalPricingText';

export default function PricingOverrides() {
  const { user } = useAuth();
  return <PricingOverridesScoped key={JSON.stringify([user?.id, user?.role, currentAuthEpoch()])} />;
}
function PricingOverridesScoped() {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(null);
  const [editVersion, setEditVersion] = useState(null);
  const [editEpoch, setEditEpoch] = useState(null);
  const [editPrice, setEditPrice] = useState('');
  const [editCurrency, setEditCurrency] = useState('');
  const [editReason, setEditReason] = useState('');
  const [confirmSave, setConfirmSave] = useState(false);
  const pricingText=regionalPricingText(i18n?.resolvedLanguage||i18n?.language,[editing,editPrice,editCurrency].filter(Boolean).join(' · '));

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const [overridesRes, comparisonRes] = await Promise.all([
      adminApi.get('/admin/pricing-overrides', { signal }),
      adminApi.get('/admin/pricing-overrides/comparison', { signal }),
    ]);
    return {
      overrides: overridesRes.data.overrides || [],
      comparison: comparisonRes.data || null,
    };
  }, []);
  const overrides = data?.overrides || [];
  const comparison = data?.comparison || null;

  const handleEdit = (override) => {
    setEditing(override.country_code);
    setEditPrice(fromMinor(Number(override.price_cents), override.currency_code) ?? '');
    setEditVersion(override.version);
    setEditEpoch(currentAuthEpoch());
    setEditCurrency(override.currency_code);
    setEditReason('');
  };

  const handleCancel = () => {
    setEditing(null);
    setEditVersion(null);
    setEditEpoch(null);
    setEditPrice('');
    setEditCurrency('');
    setEditReason('');
  };

  const handleSave = () => {
    const parsedPrice = normalizeCurrency(editCurrency) && toMinor(editPrice, editCurrency);
    if (parsedPrice === null || !editVersion || !editReason.trim()) {
      toast.error(t('superPricingOverrides.invalidPrice'));
      return;
    }
    setConfirmSave(true);
  };

  const doSave = async () => {
    try {
      assertCurrentAuthEpoch(editEpoch);
      const amount = normalizeCurrency(editCurrency) && toMinor(editPrice, editCurrency);
      if (amount === null || !editVersion || !editReason.trim()) throw new Error(t('superPricingOverrides.invalidPrice'));
      const { data: saved } = await adminApi.put(`/admin/pricing-overrides/${editing}`, {
        price_cents: amount,
        expectedVersion: editVersion,
        currency_code: editCurrency,
        reason: editReason.trim()
      }, { _authEpoch: editEpoch });
      assertCurrentAuthEpoch(editEpoch);
      if (saved?.success !== true || !saved.pricing?.version) throw new Error(t('superPricingOverrides.errorUpdate'));
      toast.success(t('superPricingOverrides.updated', { country: editing }));
      reload();
      handleCancel();
    } catch (err) {
      throw new Error(err.response?.data?.error || t('superPricingOverrides.errorUpdate'));
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-fg-orange-muted" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <DollarSign className="w-6 h-6 text-fg-orange-muted" />
          <h1 className="text-2xl font-bold text-gray-900">
            {t('superPricingOverrides.title')}
          </h1>
        </div>
        <div className="text-sm text-fg-gray-muted">
          {t('superPricingOverrides.countriesConfigured', { count: overrides.length })}
        </div>
      </div>

      {!loading && error && <AdminErrorState onRetry={reload} />}

      {/* Pricing Comparison Stats */}
      {!error && comparison && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Object.entries(comparison.by_currency || {}).map(([currency, stats]) => (
            <div
              key={currency}
              className="bg-white rounded-xl border border-gray-200 p-4"
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-gray-900">{currency}</h3>
                <span className="text-xs bg-orange-100 text-orange-700 px-2 py-1 rounded-full">
                  {t('superPricingOverrides.countriesBadge', { count: stats.count })}
                </span>
              </div>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-fg-gray">{t('superPricingOverrides.minPrice')}</span>
                  <span className="font-mono text-gray-900">
                    {currency} {fromMinor(stats.min_price, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-gray">{t('superPricingOverrides.maxPrice')}</span>
                  <span className="font-mono text-gray-900">
                    {currency} {fromMinor(stats.max_price, currency)}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t">
                  <span className="text-fg-gray">{t('superPricingOverrides.average')}</span>
                  <span className="font-mono font-semibold text-orange-600">
                    {currency} {fromMinor(stats.avg_price, currency)}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pricing Table */}
      {!error && (
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b">
                <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900">
                  {t('superPricingOverrides.colCountry')}
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900">
                  {t('superPricingOverrides.colPrice')}
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900">
                  {t('superPricingOverrides.colCurrency')}
                </th>
                <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900">
                  {t('superPricingOverrides.colStatus')}
                </th>
                <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900">
                  {t('superPricingOverrides.colAction')}
                </th>
              </tr>
            </thead>
            <tbody>
              {overrides.map((override) => (
                <tr key={override.id} className="border-b hover:bg-gray-50">
                  <td className="px-6 py-4 text-sm font-medium text-gray-900">
                    {override.country_code}
                  </td>
                  {editing === override.country_code ? (
                    <>
                      <td className="px-6 py-4">
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={t('superPricingOverrides.colPrice')}
                          value={editPrice}
                          onChange={(e) => setEditPrice(e.target.value)}
                          className="w-24 px-2 py-1 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-line-orange-300"
                        />
                      </td>
                      <td className="px-6 py-4">
                        <select
                          aria-label={t('superPricingOverrides.colCurrency')}
                          value={editCurrency}
                          onChange={(e) => { setEditCurrency(e.target.value.toUpperCase()); setEditPrice(''); }}
                          className="w-24 px-2 py-1 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-line-orange-300">
                          {!normalizeCurrency(editCurrency) && <option value={editCurrency} disabled>{editCurrency}</option>}
                          {Object.keys(CURRENCY_EXPONENTS).map(code => <option key={code}>{code}</option>)}
                        </select>
                      </td>
                      <td className="px-6 py-4">
                        <textarea
                          value={editReason}
                          onChange={(e) => setEditReason(e.target.value)}
                          aria-label={t('superFeeConfig.whyPlaceholder')}
                          placeholder={t('superFeeConfig.whyPlaceholder')}
                          className="w-40 px-2 py-1 border border-gray-300 rounded-lg text-sm resize-none h-8 focus:outline-none focus:ring-2 focus:ring-line-orange-300"
                        />
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex gap-2 justify-end">
                          <button
                            onClick={handleSave}
                            className="flex items-center gap-1 px-3 py-1 bg-solid-green hover:bg-solid-green-hover text-on-solid text-sm rounded-lg disabled:opacity-85"
                          >
                            <Save className="w-4 h-4" />
                            {t('superPlatformSettings.save')}
                          </button>
                          <button
                            onClick={handleCancel}
                            className="flex items-center gap-1 px-3 py-1 bg-gray-200 hover:bg-gray-300 text-gray-700 text-sm rounded-lg"
                          >
                            <X className="w-4 h-4" />
                            {t('superConversations.cancel')}
                          </button>
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-6 py-4 text-sm font-mono text-gray-900">
                        {fromMinor(Number(override.price_cents), override.currency_code)}
                      </td>
                      <td className="px-6 py-4 text-sm text-fg-gray">
                        {override.currency_code}
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-block px-2 py-1 rounded-full text-xs font-medium ${
                            override.is_active
                              ? 'bg-green-100 text-green-800'
                              : 'bg-gray-100 text-fg-gray'
                          }`}
                        >
                          {override.is_active ? t('superPricingOverrides.active') : t('superPricingOverrides.inactive')}
                          {' · '}{override.stripe_price_id ? pricingText.linked : pricingText.unlinked}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={() => handleEdit(override)}
                          className="flex items-center gap-2 px-3 py-1 bg-orange-100 hover:bg-orange-200 text-orange-700 text-sm rounded-lg transition"
                        >
                          <Edit2 className="w-4 h-4" />
                          {t('superFeeConfig.edit')}
                        </button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Info Box */}
      <div className="bg-blue-50 border border-line-blue-200 rounded-xl p-4">
        <div className="flex gap-3">
          <TrendingDown className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
          <div className="text-sm text-blue-900">
            <p className="font-semibold mb-1">{t('superPricingOverrides.title')}</p>
            <p>
              {t('superPricingOverrides.infoBody')}
            </p>
            <p className="mt-2 text-xs text-blue-800">
              {pricingText.scope}
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmSave}
        title={t('superPricingOverrides.confirmSaveTitle')}
        message={pricingText.confirm}
        confirmLabel={t('superPlatformSettings.save')}
        onConfirm={doSave}
        onClose={() => setConfirmSave(false)}
      />
    </div>
  );
}

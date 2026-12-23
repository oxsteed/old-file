/**
 * KitPreviewPage.jsx
 *
 * Group 15 Slice 6g (D-864): buyer-facing preview of a supplier skill
 * kit (785). Public: a buyer previews a kit the way they browse
 * products, with no sign-in required.
 *
 * Render stored lines only (D-835): names, quantities, live prices,
 * substitutions, and the fallback label all come from the kit and the
 * catalog. Nothing here is invented.
 *
 * G15-B12 (D-938): the page sells the kit through POST
 * /affiliate/kits/:kitId/add-to-cart, which resolves the lines live
 * once and writes a draft cart; the buyer then checks out through the
 * existing cart checkout. A kit that is not fully available cannot be
 * bought as a kit, so the button stays disabled with the availability
 * badge explaining why.
 */
import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { formatCents } from '../lib/format';

export default function KitPreviewPage() {
  const { t } = useTranslation();
  const { kitId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [buyBusy, setBuyBusy] = useState(false);
  const [buyError, setBuyError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function loadPreview() {
      setLoading(true);
      setNotFound(false);
      setLoadError('');
      try {
        const r = await api.get(`/affiliate/kits/${kitId}/preview`);
        if (!cancelled) setPreview(r.data.data || null);
      } catch (e) {
        if (cancelled) return;
        if (e?.response?.status === 404) setNotFound(true);
        else setLoadError(t('kitPreview.loadFailed'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (kitId) loadPreview();
    return () => { cancelled = true; };
  }, [kitId, t]);

  // Slice 7a (D-876): a paused kit reads as paused, never as an
  // empty or unavailable kit.
  const availabilityLabel = preview
    ? preview.paused
      ? t('kitPreview.availabilityPaused')
      : preview.availability === 'full'
        ? t('kitPreview.availabilityFull')
        : preview.availability === 'partial'
          ? t('kitPreview.availabilityPartial')
          : t('kitPreview.availabilityNone')
    : '';

  // G15-B12 (D-938): buy the kit as one draft cart, then land on the
  // cart page where the existing checkout takes over.
  const canBuy = Boolean(preview && !preview.paused && preview.availability === 'full' && preview.items.length > 0);
  const buyKit = async () => {
    if (!canBuy || buyBusy) return;
    setBuyBusy(true);
    setBuyError('');
    try {
      const r = await api.post(`/affiliate/kits/${kitId}/add-to-cart`);
      const cartId = r.data?.data?.cartId;
      if (!cartId) throw new Error('no cart');
      navigate(`/cart/${cartId}`);
    } catch (e) {
      setBuyError(e?.response?.data?.error || t('kitPreview.buyFailed'));
    } finally {
      setBuyBusy(false);
    }
  };

  return (
    <PageShell>
      <PageMeta title={preview ? preview.name : t('kitPreview.pageTitle')} noIndex />
      <main className="mx-auto max-w-3xl px-4 py-8">
        {loading ? (
          <p className="text-fg-gray-muted text-sm py-8">{t('kitPreview.loading')}</p>
        ) : notFound || !preview ? (
          <div className="bg-surf-gray-900 rounded-2xl p-6 space-y-3">
            <h1 className="text-xl font-bold text-fg-white">{t('kitPreview.notFoundTitle')}</h1>
            <p className="text-sm text-fg-gray-muted">{t('kitPreview.notFoundBody')}</p>
            <Link to="/products" className="inline-block text-sm font-semibold text-fg-orange-muted hover:text-fg-orange">
              {t('kitPreview.browseProducts')}
            </Link>
          </div>
        ) : (
          <div className="bg-surf-gray-900 rounded-2xl p-6 space-y-5">
            {loadError && (
              <p className="text-sm text-fg-red-muted">{loadError}</p>
            )}
            <div>
              <h1 className="text-2xl font-bold text-fg-white">{preview.name}</h1>
              {preview.skillName && (
                <p className="text-xs text-fg-gray-muted mt-1">{preview.skillName}</p>
              )}
              {preview.description && (
                <p className="text-sm text-fg-gray mt-2">{preview.description}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${preview.paused ? 'bg-yellow-500/15 text-fg-yellow-muted' : preview.availability === 'full' ? 'bg-emerald-500/15 text-fg-emerald-muted' : preview.availability === 'partial' ? 'bg-yellow-500/15 text-fg-yellow-muted' : 'bg-red-500/15 text-fg-red-muted'}`}>
                {availabilityLabel}
              </span>
              <span className="font-semibold text-fg-white">
                {t('kitPreview.estimatedTotal', { total: formatCents(preview.estimatedTotalCents || 0) })}
              </span>
            </div>
            {preview.paused && (
              <p className="text-sm text-fg-yellow-muted bg-yellow-500/10 rounded-lg px-3 py-2">
                {preview.pauseReason
                  ? t('kitPreview.pausedWithReason', { reason: preview.pauseReason })
                  : t('kitPreview.pausedBanner')}
              </p>
            )}
            {preview.items.length === 0 ? (
              <p className="text-sm text-fg-gray-muted">{t('kitPreview.noItems')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-fg-gray-muted uppercase tracking-wide text-[11px]">
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.product')}</th>
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.quantity')}</th>
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.unitPrice')}</th>
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.lineTotal')}</th>
                      <th className="text-left py-2">{t('kitPreview.table.status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-gray-800">
                    {preview.items.map((line) => (
                      <tr key={line.productId}>
                        <td className="py-2.5 pr-4 text-fg-gray-strong">
                          {line.name || t('kitPreview.unknownProduct')}
                          {line.substitution && (
                            <span className="block text-xs text-fg-gray-muted mt-0.5">
                              {t('kitPreview.substitutedWith', {
                                name: line.substitution.name || t('kitPreview.unknownProduct'),
                                reason: line.substitution.reason,
                              })}
                            </span>
                          )}
                          {/* Slice 7a (D-875): the lead time rides the line; an unset lead time shows nothing. */}
                          {line.leadTimeDays != null && (
                            <span className="block text-xs text-fg-gray-muted mt-0.5">
                              {t('kitPreview.leadTimeDays', { count: line.leadTimeDays })}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-fg-gray">{line.quantity}</td>
                        <td className="py-2.5 pr-4 text-fg-gray">
                          {line.effectiveUnitPriceCents == null ? '—' : formatCents(line.effectiveUnitPriceCents, { currency: line.effectiveCurrency || line.currency })}
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-fg-white">
                          {line.effectiveLineTotalCents == null ? '—' : formatCents(line.effectiveLineTotalCents, { currency: line.effectiveCurrency || line.currency })}
                        </td>
                        <td className="py-2.5 text-fg-gray">
                          {/* Slice 7a (D-876): a paused line reads as paused, never silently unavailable. */}
                          {line.paused
                            ? t('kitPreview.paused')
                            : line.effectiveAvailable
                              ? t('kitPreview.available')
                              : t('kitPreview.unavailable')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.availability !== 'full' && preview.fallbackLabel && (
              <p className="text-sm text-fg-yellow-muted bg-yellow-500/10 rounded-lg px-3 py-2">
                {preview.fallbackProgramType
                  ? t('kitPreview.fallbackWithProgram', { label: preview.fallbackLabel, programType: preview.fallbackProgramType })
                  : preview.fallbackLabel}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {buyError && (
                <p className="w-full text-sm text-fg-red-muted">{buyError}</p>
              )}
              {user ? (
                <button
                  type="button"
                  onClick={buyKit}
                  disabled={!canBuy || buyBusy}
                  className="rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"
                >
                  {buyBusy ? t('kitPreview.addingKit') : t('kitPreview.buyKit')}
                </button>
              ) : (
                <Link
                  to={`/login?next=${encodeURIComponent(`/kits/${kitId}`)}`}
                  className="rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover"
                >
                  {t('kitPreview.signInToBuy')}
                </Link>
              )}
              <Link to="/products" className="inline-block text-sm font-semibold text-fg-orange-muted hover:text-fg-orange">
                {t('kitPreview.browseProducts')}
              </Link>
            </div>
          </div>
        )}
      </main>
    </PageShell>
  );
}

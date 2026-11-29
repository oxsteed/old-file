/**
 * KitPreviewPage.jsx
 *
 * Group 15 Slice 6g (D-864): buyer-facing preview of a supplier skill
 * kit (785). Public: a buyer previews a kit the way they browse
 * products, with no sign-in required.
 *
 * Render stored lines only (D-835): names, quantities, live prices,
 * substitutions, and the fallback label all come from the kit and the
 * catalog. Nothing here is invented, and nothing here sells anything:
 * there is no purchase flow in this slice, so the page links back to
 * the marketplace instead of a checkout that does not exist.
 */
import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { formatCents } from '../lib/format';

export default function KitPreviewPage() {
  const { t } = useTranslation();
  const { kitId } = useParams();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');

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

  return (
    <PageShell>
      <PageMeta title={preview ? preview.name : t('kitPreview.pageTitle')} noIndex />
      <main className="mx-auto max-w-3xl px-4 py-8">
        {loading ? (
          <p className="text-gray-500 text-sm py-8">{t('kitPreview.loading')}</p>
        ) : notFound || !preview ? (
          <div className="bg-gray-900 rounded-2xl p-6 space-y-3">
            <h1 className="text-xl font-bold text-white">{t('kitPreview.notFoundTitle')}</h1>
            <p className="text-sm text-gray-400">{t('kitPreview.notFoundBody')}</p>
            <Link to="/products" className="inline-block text-sm font-semibold text-orange-400 hover:text-orange-300">
              {t('kitPreview.browseProducts')}
            </Link>
          </div>
        ) : (
          <div className="bg-gray-900 rounded-2xl p-6 space-y-5">
            {loadError && (
              <p className="text-sm text-red-400">{loadError}</p>
            )}
            <div>
              <h1 className="text-2xl font-bold text-white">{preview.name}</h1>
              {preview.skillName && (
                <p className="text-xs text-gray-400 mt-1">{preview.skillName}</p>
              )}
              {preview.description && (
                <p className="text-sm text-gray-300 mt-2">{preview.description}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${preview.paused ? 'bg-yellow-500/15 text-yellow-400' : preview.availability === 'full' ? 'bg-emerald-500/15 text-emerald-400' : preview.availability === 'partial' ? 'bg-yellow-500/15 text-yellow-400' : 'bg-red-500/15 text-red-400'}`}>
                {availabilityLabel}
              </span>
              <span className="font-semibold text-white">
                {t('kitPreview.estimatedTotal', { total: formatCents(preview.estimatedTotalCents || 0) })}
              </span>
            </div>
            {preview.paused && (
              <p className="text-sm text-yellow-400 bg-yellow-500/10 rounded-lg px-3 py-2">
                {preview.pauseReason
                  ? t('kitPreview.pausedWithReason', { reason: preview.pauseReason })
                  : t('kitPreview.pausedBanner')}
              </p>
            )}
            {preview.items.length === 0 ? (
              <p className="text-sm text-gray-500">{t('kitPreview.noItems')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-gray-500 uppercase tracking-wide text-[11px]">
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.product')}</th>
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.quantity')}</th>
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.unitPrice')}</th>
                      <th className="text-left py-2 pr-4">{t('kitPreview.table.lineTotal')}</th>
                      <th className="text-left py-2">{t('kitPreview.table.status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800">
                    {preview.items.map((line) => (
                      <tr key={line.productId}>
                        <td className="py-2.5 pr-4 text-gray-200">
                          {line.name || t('kitPreview.unknownProduct')}
                          {line.substitution && (
                            <span className="block text-xs text-gray-500 mt-0.5">
                              {t('kitPreview.substitutedWith', {
                                name: line.substitution.name || t('kitPreview.unknownProduct'),
                                reason: line.substitution.reason,
                              })}
                            </span>
                          )}
                          {/* Slice 7a (D-875): the lead time rides the line; an unset lead time shows nothing. */}
                          {line.leadTimeDays != null && (
                            <span className="block text-xs text-gray-500 mt-0.5">
                              {t('kitPreview.leadTimeDays', { count: line.leadTimeDays })}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-gray-300">{line.quantity}</td>
                        <td className="py-2.5 pr-4 text-gray-300">
                          {line.effectiveUnitPriceCents == null ? '—' : formatCents(line.effectiveUnitPriceCents)}
                        </td>
                        <td className="py-2.5 pr-4 font-semibold text-white">
                          {line.effectiveLineTotalCents == null ? '—' : formatCents(line.effectiveLineTotalCents)}
                        </td>
                        <td className="py-2.5 text-gray-300">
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
              <p className="text-sm text-yellow-400 bg-yellow-500/10 rounded-lg px-3 py-2">
                {preview.fallbackProgramType
                  ? t('kitPreview.fallbackWithProgram', { label: preview.fallbackLabel, programType: preview.fallbackProgramType })
                  : preview.fallbackLabel}
              </p>
            )}
            <div>
              <Link to="/products" className="inline-block text-sm font-semibold text-orange-400 hover:text-orange-300">
                {t('kitPreview.browseProducts')}
              </Link>
            </div>
          </div>
        )}
      </main>
    </PageShell>
  );
}

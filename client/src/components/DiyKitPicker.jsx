import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { jobKitsApi, cartApi } from '../api/marketplaceApi';
import { formatMoney } from '../lib/format';

/**
 * Group 1, item 32: customer-facing DIY kit picker. The curated job kits
 * already existed for the helper parts-list flow; this surface lets a
 * customer pick a kit, see its estimated total, and build it into a draft
 * cart. Prices are live DB prices, re-read at build time by the server.
 * Items the catalog cannot supply are reported as omitted, never silently
 * swapped (see item 34 for the substitution preview).
 *
 * Group 1, item 31: when the caller passes the job's category, the kits
 * whose items share that catalog category surface first, marked as
 * matching this job. No skill taxonomy is invented: the match is derived
 * from the kits' live product categories (listJobKits `categories`).
 */
export default function DiyKitPicker({ signedIn, category }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [kits, setKits] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [building, setBuilding] = useState(null);
  const [lastOmitted, setLastOmitted] = useState(null);
  // Group 1, item 34: substitution preview per kit.
  const [previewJobType, setPreviewJobType] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const load = useCallback(() => {
    if (!signedIn) return;
    jobKitsApi.listKits()
      .then((r) => setKits(Array.isArray(r.data?.kits) ? r.data.kits : []))
      .catch(() => setKits([]))
      .finally(() => setLoaded(true));
  }, [signedIn]);

  useEffect(load, [load]);

  async function buildKit(jobType) {
    setBuilding(jobType);
    setLastOmitted(null);
    try {
      const { data } = await jobKitsApi.buildKit(jobType);
      if (data.omitted?.length) setLastOmitted({ jobType, items: data.omitted });
      navigate(`/cart/${data.cartId}`);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('marketplace.kits.buildFailed'));
    } finally {
      setBuilding(null);
    }
  }

  async function loadPreview(jobType) {
    if (previewJobType === jobType) {
      setPreviewJobType(null);
      setPreview(null);
      return;
    }
    setPreviewJobType(jobType);
    setPreviewLoading(true);
    try {
      const { data } = await jobKitsApi.previewKit(jobType);
      setPreview(data);
    } catch {
      setPreview(null);
      toast.error(t('marketplace.kits.previewFailed'));
    } finally {
      setPreviewLoading(false);
    }
  }

  // Group 1, item 34: build the kit, then add the chosen substitute for
  // the omitted item to the same draft cart. The customer picks; nothing
  // is auto-swapped.
  async function buildWithSubstitute(jobType, omittedItem, substitute) {
    setBuilding(jobType);
    try {
      const { data } = await jobKitsApi.buildKit(jobType);
      await cartApi.addItem(data.cartId, substitute.productId, omittedItem.quantity || 1, `Substitute for ${omittedItem.productName || omittedItem.sku}`);
      navigate(`/cart/${data.cartId}`);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('marketplace.kits.buildFailed'));
    } finally {
      setBuilding(null);
    }
  }

  if (!signedIn || !loaded || kits.length === 0) return null;

  // Group 1, item 31: rank the kits matching the job's category first.
  // A kit matches when one of its items' catalog categories appears in
  // the job category (or vice versa), compared case-insensitively on
  // words of at least 4 characters so "Plumbing - General" matches
  // "plumbing" but a short fragment cannot match everything.
  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const nCategory = norm(category);
  const kitMatchesCategory = (kit) => nCategory.length >= 4 && (kit.categories || []).some((c) => {
    const nc = norm(c);
    return nc.length >= 4 && (nCategory.includes(nc) || nc.includes(nCategory));
  });
  const matchedKits = category ? kits.filter(kitMatchesCategory) : [];
  const orderedKits = [...matchedKits, ...kits.filter((k) => !kitMatchesCategory(k))];

  return (
    <section aria-label={t('marketplace.kits.title')} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/60 p-4">
      <h2 className="text-lg font-semibold text-fg-white">{t('marketplace.kits.title')}</h2>
      <p className="text-sm text-fg-gray-muted mt-1">{t('marketplace.kits.hint')}</p>
      {matchedKits.length > 0 && (
        <p className="text-sm text-fg-orange mt-1">{t('marketplace.kits.matchedHint', { category, count: matchedKits.length })}</p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
        {orderedKits.map((kit) => (
          <div key={kit.jobType} className="rounded-xl border border-line-gray-700 bg-surf-gray-900 p-3 flex flex-col gap-2">
            <span className="font-medium text-fg-white">{kit.jobType}</span>
            {kitMatchesCategory(kit) && (
              <span className="text-[11px] font-semibold text-fg-orange-muted">{t('marketplace.kits.matchedBadge')}</span>
            )}
            <span className="text-sm text-fg-gray-muted">
              {t('marketplace.kits.items', { available: kit.availableCount, total: kit.itemCount })}
              {kit.missingCount > 0 && ` · ${t('marketplace.kits.missing', { count: kit.missingCount })}`}
            </span>
            <span className="text-sm font-semibold text-fg-white">
              {t('marketplace.kits.estimatedTotal', {
                amount: formatMoney(kit.estimatedTotalCents / 100, { currency: kit.currency }),
              })}
            </span>
            <button
              type="button"
              onClick={() => buildKit(kit.jobType)}
              disabled={!kit.buildable || building === kit.jobType}
              className="mt-auto px-3 py-2 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-sm font-semibold disabled:opacity-85" data-track="ui.cb95c3cc30.1"
            >
              {building === kit.jobType ? t('marketplace.kits.building') : t('marketplace.kits.buildKit')}
            </button>
            {kit.missingCount > 0 && (
              <button
                type="button"
                onClick={() => loadPreview(kit.jobType)}
                className="px-3 py-2 rounded-xl border border-line-gray-700 text-fg-gray text-sm font-medium hover:bg-surf-gray-800" data-track="ui.cb95c3cc30.2"
              >
                {previewJobType === kit.jobType ? t('marketplace.kits.hidePreview') : t('marketplace.kits.previewSubstitutes')}
              </button>
            )}
          </div>
        ))}
      </div>
      {previewJobType && (
        <div className="mt-4 rounded-xl border border-line-gray-700 bg-surf-gray-900 p-3">
          {previewLoading ? (
            <p className="text-sm text-fg-gray-muted">{t('marketplace.kits.previewLoading')}</p>
          ) : preview ? (
            <>
              <h3 className="font-medium text-fg-white">{t('marketplace.kits.previewTitle', { jobType: preview.jobType })}</h3>
              {preview.omitted.length === 0 ? (
                <p className="text-sm text-fg-gray-muted mt-1">{t('marketplace.kits.previewAllAvailable')}</p>
              ) : (
                <ul className="mt-2 space-y-3">
                  {preview.omitted.map((om) => (
                    <li key={om.sku} className="text-sm">
                      <span className="text-fg-gray">
                        {t('marketplace.kits.omittedItem', { name: om.productName || om.sku })}
                      </span>
                      {om.substitutes?.length ? (
                        <ul className="mt-1 space-y-1 ps-3">
                          {om.substitutes.map((sub) => (
                            <li key={sub.productId} className="flex items-center justify-between gap-2">
                              <span className="text-fg-gray">
                                {sub.name} · {formatMoney(sub.unitPriceCents / 100, { currency: sub.currency })}
                              </span>
                              <button
                                type="button"
                                onClick={() => buildWithSubstitute(preview.jobType, om, sub)}
                                disabled={building === preview.jobType}
                                className="shrink-0 px-2 py-1 rounded-lg bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-xs font-semibold disabled:opacity-85" data-track="ui.cb95c3cc30.3"
                              >
                                {t('marketplace.kits.useInstead')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-fg-gray-muted ps-3">{t('marketplace.kits.noSubstitutes')}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="text-sm text-fg-gray-muted">{t('marketplace.kits.previewFailed')}</p>
          )}
        </div>
      )}
      {lastOmitted && (
        <p role="status" className="text-sm text-fg-amber mt-3">
          {t('marketplace.kits.omittedNotice', {
            jobType: lastOmitted.jobType,
            items: lastOmitted.items.map((o) => o.productName || o.sku).join(', '),
          })}
        </p>
      )}
    </section>
  );
}

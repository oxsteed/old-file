import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { formatMoney } from '../shared/money.js';

/**
 * Bonus Credit tender at checkout (slice D): default ON, the
 * customer can opt out. The server re-quotes and caps the amount
 * by spendable balance and order total, so this line is an honest
 * estimate from the wallet balance, never an authority. Hidden
 * when the program is disabled or the spendable balance in this
 * currency is zero (page-honesty: no dead options).
 *
 * onChange({ useBonus, appliedMinor, spendableMinor }) fires on
 * mount (once the balance loads) and on every toggle/total change.
 */
export default function BonusTenderToggle({ currency = 'USD', totalMinor = 0, onChange }) {
  const { t, i18n } = useTranslation();
  const [spendableMinor, setSpendableMinor] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [useBonus, setUseBonus] = useState(true);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const cur = String(currency || 'USD').toUpperCase();

  useEffect(() => {
    let cancelled = false;
    api.get('/credit-cashback/wallet')
      .then((r) => r.data)
      .then((data) => {
        if (cancelled) return;
        const balance = (data?.balances || []).find(
          (b) => String(b.currencyCode || '').toUpperCase() === cur,
        );
        setSpendableMinor(Math.max(0, Number(balance?.spendableMinor) || 0));
        setEnabled(data?.config?.enabled !== false);
      })
      .catch(() => {
        if (!cancelled) { setSpendableMinor(0); setEnabled(false); }
      });
    return () => { cancelled = true; };
  }, [cur]);

  const total = Math.max(0, Math.floor(Number(totalMinor) || 0));
  const appliedMinor = useBonus && spendableMinor
    ? Math.min(spendableMinor, total)
    : 0;

  useEffect(() => {
    onChangeRef.current?.({
      useBonus,
      appliedMinor,
      spendableMinor: spendableMinor || 0,
    });
  }, [useBonus, appliedMinor, spendableMinor]);

  if (!enabled || !spendableMinor || spendableMinor <= 0 || total <= 0) return null;

  const applied = formatMoney(Math.min(spendableMinor, total), cur, i18n.language);
  const due = formatMoney(Math.max(0, total - appliedMinor), cur, i18n.language);
  const balance = formatMoney(spendableMinor, cur, i18n.language);

  return (
    <div className="border rounded-lg p-3 text-sm" data-testid="bonus-tender-toggle">
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={useBonus}
          onChange={(e) => setUseBonus(e.target.checked)}
          className="mt-1"
          data-track-private data-track="ui.4791b22bc7.1"
        />
        <span className="flex-1">
          <span className="block font-semibold">
            {t('bonusTender.applyLine', { amount: applied })}
          </span>
          <span className="block text-xs text-gray-600 dark:text-gray-400">
            {t('bonusTender.balanceLine', { balance })}
          </span>
          {useBonus && (
            <span className="block text-xs mt-1">
              {t('bonusTender.dueLine', { amount: due })}
            </span>
          )}
        </span>
      </label>
    </div>
  );
}

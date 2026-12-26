import { useTranslation } from 'react-i18next';
import {
  CreditSubNav,
} from './shared';
import OxsteedCreditBackfill from '../OxsteedCreditBackfill';

export default function OxsteedCreditBackfillPage() {
  const { t } = useTranslation('credit');
  return (
      <main className="mx-auto w-full max-w-[1500px] space-y-6 pb-10">
        <CreditSubNav />
      <header className="credit-admin-experience ca-card">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="mt-2 ca-heading">{t('adminCreditBackfill.eyebrow')}</h1>
          </div>
        </div>
      </header>
      <OxsteedCreditBackfill />
      </main>
  );
}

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
      <header className="rounded-3xl border border-line-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-fg-white sm:text-3xl">{t('adminCreditBackfill.eyebrow')}</h1>
          </div>
        </div>
      </header>
      <OxsteedCreditBackfill />
      </main>
  );
}

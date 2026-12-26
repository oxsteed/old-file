import '../../../../styles/CreditAdminExperience.css';
import './CreditGovernanceExperience.css';
import { useState } from 'react';
import { useAuth } from '../../../../hooks/useAuth';
import { currentAuthEpoch } from '../../../../api/authSessionEpoch';
import { useTranslation } from 'react-i18next';
import { CreditSubNav } from './shared';
import OversightSection from './licence/OversightSection';
import ConsumerSection from './licence/ConsumerSection';
import MoneyOutSection from './licence/MoneyOutSection';
import DormancySection from './licence/DormancySection';
import AccessReviewSection from './licence/AccessReviewSection';
import ReportsSection from './licence/ReportsSection';
import WindDownSection from './licence/WindDownSection';
import ComplianceSection from './licence/ComplianceSection';
import FxLimitsSection from './licence/FxLimitsSection';

export const LICENCE_TABS = [
  { id: 'oversight', Component: OversightSection },
  { id: 'consumer', Component: ConsumerSection },
  { id: 'moneyOut', Component: MoneyOutSection },
  { id: 'compliance', Component: ComplianceSection },
  { id: 'dormancy', Component: DormancySection },
  { id: 'access', Component: AccessReviewSection },
  { id: 'reports', Component: ReportsSection },
  { id: 'windDown', Component: WindDownSection },
  { id: 'fx', Component: FxLimitsSection },
];

/** OxSteed Credit licence controls (/api/admin/super/credit-licence). */
export default function OxsteedCreditLicencePage(){const {user}=useAuth();return <LicenceWorkspace key={JSON.stringify([user?.id??null,user?.role??null,currentAuthEpoch()])}/>;}
function LicenceWorkspace() {
  const { t } = useTranslation('credit');
  const [tab, setTab] = useState(LICENCE_TABS[0].id);
  const Active = LICENCE_TABS.find((x) => x.id === tab)?.Component || OversightSection;
  return (
    <main className="credit-admin-experience credit-governance licence-experience mx-auto w-full max-w-[1500px] space-y-6 pb-10">
      <CreditSubNav />
      <header className="ca-card ca-governance-header">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
        <h1 className="ca-heading mt-2">{t('adminLicence.title')}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-fg-gray-muted">{t('adminLicence.intro')}</p>
      </header>
      <div role="tablist" aria-label={t('adminLicence.title')} className="ca-tablist" onKeyDown={(event) => { const index = LICENCE_TABS.findIndex(x => x.id === tab); const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'; const delta = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0; const target = event.key === 'Home' ? 0 : event.key === 'End' ? LICENCE_TABS.length - 1 : delta ? (index + delta + LICENCE_TABS.length) % LICENCE_TABS.length : -1; if (target < 0) return; event.preventDefault(); const id = LICENCE_TABS[target].id; setTab(id); document.getElementById(`licence-tab-${id}`)?.focus(); }}>
        {LICENCE_TABS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            id={`licence-tab-${x.id}`}
            aria-selected={tab === x.id}
            tabIndex={tab === x.id ? 0 : -1}
            aria-controls={`licence-panel-${x.id}`}
            onClick={() => setTab(x.id)}
            className="ca-secondary"
          >
            {t(`adminLicence.tabs.${x.id}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`licence-panel-${tab}`} aria-labelledby={`licence-tab-${tab}`}>
        <Active />
      </div>
    </main>
  );
}

import LegalPageLayout from '../components/LegalPageLayout';
import { useTranslation } from 'react-i18next';
import { useCookieConsentContext } from '../context/CookieConsentContext';

export default function CookiePolicyPage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const { openSettings } = useCookieConsentContext();

  return (
    <LegalPageLayout
      title={t('cookiePolicyPage.title')}
      description={t('cookiePolicyPage.section1Text')}
      effectiveDate="2026-10-13"
      embedded={embedded}
      sections={[{ id: 'cookiepolicy-1', label: t('cookiePolicyPage.section1Title') }, { id: 'cookiepolicy-2', label: t('cookiePolicyPage.section2Title') }, { id: 'cookiepolicy-3', label: t('cookiePolicyPage.section3Title') }, { id: 'cookiepolicy-4', label: t('cookiePolicyPage.section4Title') }, { id: 'cookiepolicy-5', label: t('cookiePolicyPage.section5Title') }, { id: 'cookiepolicy-6', label: t('cookiePolicyPage.section6Title') }, { id: 'cookiepolicy-7', label: t('cookiePolicyPage.section7Title') }, { id: 'cookiepolicy-8', label: t('cookiePolicyPage.section8Title') }, { id: 'cookiepolicy-9', label: t('cookiePolicyPage.section9Title') }, { id: 'cookiepolicy-10', label: t('cookiePolicyPage.section10Title') }]}
    >
      <section id="cookiepolicy-1" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section1Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section1Text')}
        </p>
      </section>

      <section id="cookiepolicy-2" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section2Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section2Text')}
        </p>
      </section>

      <section id="cookiepolicy-3" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section3Title')}
        </h2>
        <div className="legal-reading__table-wrap"><table className="legal-reading__table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">{t('cookiePolicyPage.tableCategory')}</th>
              <th scope="col" role="columnheader">{t('cookiePolicyPage.tablePurpose')}</th>
              <th scope="col" role="columnheader">{t('cookiePolicyPage.tableDuration')}</th>
              <th scope="col" role="columnheader">{t('cookiePolicyPage.tableRequired')}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            <tr role="row">
              <td role="cell" data-label={t('cookiePolicyPage.tableCategory')}><strong>{t('cookiePolicyPage.tableEssentialCategory')}</strong></td>
              <td role="cell" data-label={t('cookiePolicyPage.tablePurpose')}>{t('cookiePolicyPage.tableEssentialPurpose')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableDuration')}>{t('cookiePolicyPage.tableEssentialDuration')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableRequired')}>{t('cookiePolicyPage.tableYes')}</td>
            </tr>
            <tr role="row">
              <td role="cell" data-label={t('cookiePolicyPage.tableCategory')}><strong>{t('cookiePolicyPage.tableAnalyticsCategory')}</strong></td>
              <td role="cell" data-label={t('cookiePolicyPage.tablePurpose')}>{t('cookiePolicyPage.tableAnalyticsPurpose')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableDuration')}>{t('cookiePolicyPage.tableAnalyticsDuration')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableRequired')}>{t('cookiePolicyPage.tableNo')}</td>
            </tr>
            <tr role="row">
              <td role="cell" data-label={t('cookiePolicyPage.tableCategory')}><strong>{t('cookiePolicyPage.tableMarketingCategory')}</strong></td>
              <td role="cell" data-label={t('cookiePolicyPage.tablePurpose')}>{t('cookiePolicyPage.tableMarketingPurpose')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableDuration')}>{t('cookiePolicyPage.tableMarketingDuration')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableRequired')}>{t('cookiePolicyPage.tableNo')}</td>
            </tr>
            <tr role="row">
              <td role="cell" data-label={t('cookiePolicyPage.tableCategory')}><strong>{t('cookiePolicyPage.tableFunctionalCategory')}</strong></td>
              <td role="cell" data-label={t('cookiePolicyPage.tablePurpose')}>{t('cookiePolicyPage.tableFunctionalPurpose')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableDuration')}>{t('cookiePolicyPage.tableFunctionalDuration')}</td>
              <td role="cell" data-label={t('cookiePolicyPage.tableRequired')}>{t('cookiePolicyPage.tableNo')}</td>
            </tr>
          </tbody>
        </table></div>
      </section>

      <section id="cookiepolicy-4" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section4Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section4Text')}
        </p>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('cookiePolicyPage.section4Choice1')}</li>
          <li>{t('cookiePolicyPage.section4Choice2')}</li>
          <li>{t('cookiePolicyPage.section4Choice3')}</li>
        </ul>
        <p className="mb-3">
          {t('cookiePolicyPage.section4Footer')}
        </p>
        <button type="button" className="legal-reading__secondary" onClick={openSettings} data-track="ui.aac235bfd0.1">{t('footer.manageCookies')}</button>
      </section>

      <section id="cookiepolicy-5" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section5Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section5Text')}
        </p>
      </section>

      <section id="cookiepolicy-6" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section6Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section6Text')}
        </p>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('cookiePolicyPage.section6ThirdParty1')}</li>
          <li>{t('cookiePolicyPage.section6ThirdParty2')}</li>
        </ul>
      </section>

      <section id="cookiepolicy-7" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section7Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section7Text')}
        </p>
      </section>

      <section id="cookiepolicy-8" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section8Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section8Text')}
          <a href="/do-not-sell" className="text-fg-orange-muted underline" data-track="ui.aac235bfd0.2">
            {t('cookiePolicyPage.section8Link')}
          </a>
          {t('cookiePolicyPage.section8Suffix')}
        </p>
      </section>

      <section id="cookiepolicy-9" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section9Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section9Text')}
        </p>
      </section>

      <section id="cookiepolicy-10" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('cookiePolicyPage.section10Title')}
        </h2>
        <p className="mb-3">
          {t('cookiePolicyPage.section10Text')}
          <a href="mailto:privacy@oxsteed.com" className="text-fg-orange-muted underline" data-track="ui.aac235bfd0.3">
            privacy@oxsteed.com
          </a>
          {t('cookiePolicyPage.section10Suffix')}
        </p>
      </section>
    </LegalPageLayout>
  );
}

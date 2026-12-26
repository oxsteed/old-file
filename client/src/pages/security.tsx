import LegalPageLayout from '../components/LegalPageLayout';
import { useTranslation } from 'react-i18next';

export default function SecurityPolicy({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();

  return (
    <LegalPageLayout
      title={t('securityPolicyPage.title')}
      description={t('securityPolicyPage.section1Text')}
      effectiveDate="2026-10-13"
      embedded={embedded}
      sections={[{ id: 'security-1', label: t('securityPolicyPage.section1Title') }, { id: 'security-2', label: t('securityPolicyPage.section2Title') }, { id: 'security-3', label: t('securityPolicyPage.section3Title') }, { id: 'security-4', label: t('securityPolicyPage.section4Title') }, { id: 'security-5', label: t('securityPolicyPage.section5Title') }, { id: 'security-6', label: t('securityPolicyPage.section6Title') }, { id: 'security-7', label: t('securityPolicyPage.section7Title') }]}
    >
      <section id="security-1" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section1Title')}
        </h2>
        <p className="mb-3">
          {t('securityPolicyPage.section1Text')}
        </p>
      </section>

      <section id="security-2" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section2Title')}
        </h2>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('securityPolicyPage.section2List1')}</li>
          <li>{t('securityPolicyPage.section2List2')}</li>
          <li>{t('securityPolicyPage.section2List3')}</li>
          <li>{t('securityPolicyPage.section2List4')}</li>
          <li>{t('securityPolicyPage.section2List5')}</li>
          <li>{t('securityPolicyPage.section2List6')}</li>
          <li>{t('securityPolicyPage.section2List7')}</li>
          <li>{t('securityPolicyPage.section2List8')}</li>
        </ul>
      </section>

      <section id="security-3" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section3Title')}
        </h2>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('securityPolicyPage.section3List1')}</li>
          <li>{t('securityPolicyPage.section3List2')}</li>
          <li>{t('securityPolicyPage.section3List3')}</li>
          <li>{t('securityPolicyPage.section3List4')}</li>
        </ul>
      </section>

      <section id="security-4" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section4Title')}
        </h2>
        <p className="mb-3">
          {t('securityPolicyPage.section4Text')}
        </p>
        <p className="mb-3">
          <a href="mailto:security@oxsteed.com" className="text-fg-orange-muted underline" data-track="ui.006bbf9fdf.1">
            security@oxsteed.com
          </a>
        </p>
        <p className="mb-3">{t('securityPolicyPage.section4Include')}</p>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('securityPolicyPage.section4Include1')}</li>
          <li>{t('securityPolicyPage.section4Include2')}</li>
          <li>{t('securityPolicyPage.section4Include3')}</li>
          <li>{t('securityPolicyPage.section4Include4')}</li>
        </ul>
        <p className="mb-3">
          {t('securityPolicyPage.section4Response')}
        </p>
        <p className="mb-3">
          {t('securityPolicyPage.section4DoNot')}
        </p>
      </section>

      <section id="security-5" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section5Title')}
        </h2>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('securityPolicyPage.section5List1')}</li>
          <li>{t('securityPolicyPage.section5List2')}</li>
          <li>{t('securityPolicyPage.section5List3')}</li>
          <li>{t('securityPolicyPage.section5List4')}</li>
          <li>{t('securityPolicyPage.section5List5')}</li>
          <li>{t('securityPolicyPage.section5List6')}</li>
        </ul>
      </section>

      <section id="security-6" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section6Title')}
        </h2>
        <p className="mb-3">
          {t('securityPolicyPage.section6Text')}
        </p>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          <li>{t('securityPolicyPage.section6List1')}</li>
          <li>{t('securityPolicyPage.section6List2')}</li>
          <li>{t('securityPolicyPage.section6List3')}</li>
          <li>{t('securityPolicyPage.section6List4')}</li>
          <li>{t('securityPolicyPage.section6List5')}</li>
        </ul>
      </section>

      <section id="security-7" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('securityPolicyPage.section7Title')}
        </h2>
        <p className="mb-3">
          {t('securityPolicyPage.section7Text')}
        </p>
        <p className="mb-3">
          OxSteed LLC<br />
          {t('securityPolicyPage.section7Attention')}<br />
          Springfield, Ohio<br />
          <a href="mailto:legal@oxsteed.com" className="text-fg-orange-muted underline" data-track="ui.006bbf9fdf.2">legal@oxsteed.com</a>
        </p>
      </section>
    </LegalPageLayout>
  );
}

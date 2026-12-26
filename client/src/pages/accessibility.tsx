import LegalPageLayout from '../components/LegalPageLayout';
import { useTranslation } from 'react-i18next';

export default function AccessibilityPage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();

  const measures = [
    t('accessibilityPage.measures.one'),
    t('accessibilityPage.measures.two'),
    t('accessibilityPage.measures.three'),
    t('accessibilityPage.measures.four'),
    t('accessibilityPage.measures.five'),
  ];

  return (
    <LegalPageLayout
      title={t('accessibilityPage.title')}
      description={t('accessibilityPage.overview')}
      effectiveDate="2026-10-13"
      embedded={embedded}
      sections={[{ id: 'accessibility-1', label: t('accessibilityPage.sections.commitment') }, { id: 'accessibility-2', label: t('accessibilityPage.sections.conformance') }, { id: 'accessibility-3', label: t('accessibilityPage.sections.measures') }, { id: 'accessibility-4', label: t('accessibilityPage.sections.feedback') }]}
    >
      <section id="accessibility-1" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('accessibilityPage.sections.commitment')}
        </h2>
        <p className="mb-3">
          {t('accessibilityPage.overview')}
        </p>
      </section>

      <section id="accessibility-2" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('accessibilityPage.sections.conformance')}
        </h2>
        <p className="mb-3">
          {t('accessibilityPage.conformance')}
        </p>
      </section>

      <section id="accessibility-3" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('accessibilityPage.sections.measures')}
        </h2>
        <ul className="list-disc ms-5 space-y-2 mb-3">
          {measures.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section id="accessibility-4" tabIndex={-1} className="mb-8">
        <h2 className="text-lg font-bold text-fg-orange-muted mb-3">
          {t('accessibilityPage.sections.feedback')}
        </h2>
        <p className="mb-3">
          {t('accessibilityPage.feedback')}
        </p>
        <p className="mb-3">
          {t('accessibilityPage.emailLabel')}
          <a
            href="mailto:support@oxsteed.com"
            className="text-fg-orange-muted underline" data-track="ui.ce4ad80600.1"
          >
            support@oxsteed.com
          </a>
        </p>
        <p className="mb-3">
          {t('accessibilityPage.responseTime')}
        </p>
      </section>
    </LegalPageLayout>
  );
}

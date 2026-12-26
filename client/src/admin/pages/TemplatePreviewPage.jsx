import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../../components/PageMeta';
import { TEMPLATE_REGISTRY, ProfileTemplateRenderer } from '../../components/profileTemplates/index';
import { DEMO_TEMPLATE_PROFILE_DATA } from '../utils/templatePreviewData';

export default function TemplatePreviewPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const slug = params.get('slug') || 'default';

  const meta = useMemo(() => TEMPLATE_REGISTRY[slug] || TEMPLATE_REGISTRY.default, [slug]);
  const displayName = meta?.name || slug;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-white">
      <PageMeta title={`${displayName} - ${t('adminTemplates.previewPageTitle')}`} />
      <div className="sticky top-0 z-20 border-b border-gray-200 dark:border-gray-800 bg-gray-50/95 dark:bg-gray-950/95 backdrop-blur px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-fg-amber-muted font-semibold uppercase tracking-wide">
            {t('adminTemplates.sampleBanner')}
          </p>
          <h1 className="text-lg font-bold text-gray-900 dark:text-white">{displayName}</h1>
          <p className="text-xs text-fg-gray-muted font-mono">{slug}</p>
        </div>
        <Link
          to="/admin/templates"
          className="text-sm text-fg-blue-muted hover:text-fg-blue font-medium"
        >
          {t('adminTemplates.backToManagement')}
        </Link>
      </div>
      <div className="max-w-5xl mx-auto px-2 py-4">
        <ProfileTemplateRenderer slug={slug} profileData={DEMO_TEMPLATE_PROFILE_DATA} />
      </div>
    </div>
  );
}

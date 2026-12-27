import { useState } from 'react';
import { useTranslation } from 'react-i18next';

// Shared legacy content presentation. Mounting and mutations remain
// selected by the Business Hub's existing launch and permission policy.
export function ServicesTab({ services, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();
  const list = Array.isArray(services) ? services : [];

  if (list.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noServicesYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.addServicesToYourBusiness')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.83">{t('businessHub.addService')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {list.map(svc => (
        <div key={svc.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex-1">
              <h4 className="font-semibold text-fg-white">{svc.name}</h4>
              {svc.description && <p className="text-sm text-fg-gray-muted mt-1">{svc.description}</p>}
              <p className="text-sm text-fg-orange-muted mt-2">${svc.price || 0}{svc.price_unit === 'hour' ? '/hr' : ''}</p>
              {!svc.is_active && <span style={{ fontSize: '0.75rem', color: '#f87171', marginLeft: '0.5rem' }}>({t('businessHub.rooms.inactive')})</span>}
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-surf-gray-800 hover:bg-surf-gray-700 rounded transition sm:flex-none" onClick={() => onEdit(svc)} data-track="ui.83b215c0c9.84">{t('businessHub.btnEdit')}</button>
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-red-500/10 hover:bg-red-500/20 text-fg-red-muted rounded transition sm:flex-none" onClick={() => onDelete(svc)} data-track="ui.83b215c0c9.85">{t('businessHub.btnDelete')}</button>
            </div>
          </div>
        </div>
      ))}
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.86">
        {t('businessHub.addService')}
      </button>
    </div>
  );
}

export function GalleryTab({ gallery, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();

  if (!gallery || gallery.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noGalleryYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.uploadPhotosToShowcase')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.87">{t('businessHub.uploadPhotos')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
        {gallery.map(photo => (
          <div key={photo.id} className="relative bg-surf-gray-900 rounded-lg overflow-hidden border border-line-gray-800 group">
            <img src={photo.url} alt={photo.alt || photo.caption || t('businessHub.galleryPhoto')} className="w-full h-48 object-cover" loading="lazy" />
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2">
              <button className="px-3 py-1 text-sm bg-solid-orange hover:bg-solid-orange-hover rounded text-on-solid" onClick={() => onEdit(photo)} data-track="ui.83b215c0c9.88">{t('businessHub.btnEdit')}</button>
              <button className="px-3 py-1 text-sm bg-solid-red hover:bg-solid-red-hover rounded text-on-solid" onClick={() => onDelete(photo)} data-track="ui.83b215c0c9.89">{t('businessHub.btnDelete')}</button>
            </div>
          </div>
        ))}
      </div>
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.90">
        {t('businessHub.uploadPhotos')}
      </button>
    </div>
  );
}

export function PoliciesTab({ policies, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();

  if (!policies || policies.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noPoliciesYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.addPoliciesForClients')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.91">{t('businessHub.addPolicy')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {policies.map(policy => (
        <div key={policy.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex-1">
              <h4 className="font-semibold text-fg-white">{policy.title}</h4>
              <p className="text-sm text-fg-gray-muted mt-2" style={{ whiteSpace: 'pre-wrap' }}>{policy.content}</p>
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-surf-gray-800 hover:bg-surf-gray-700 rounded transition sm:flex-none" onClick={() => onEdit(policy)} data-track="ui.83b215c0c9.92">{t('businessHub.btnEdit')}</button>
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-red-500/10 hover:bg-red-500/20 text-fg-red-muted rounded transition sm:flex-none" onClick={() => onDelete(policy)} data-track="ui.83b215c0c9.93">{t('businessHub.btnDelete')}</button>
            </div>
          </div>
        </div>
      ))}
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.94">
        {t('businessHub.addPolicy')}
      </button>
    </div>
  );
}

export function FAQsTab({ faqs, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState(null);

  if (!faqs || faqs.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noFAQsYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.addFAQsForClients')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.95">{t('businessHub.addFAQ')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {faqs.map(faq => (
        <div key={faq.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg">
          <button
            onClick={() => setExpandedId(expandedId === faq.id ? null : faq.id)}
            className="w-full px-4 py-3 flex justify-between items-center hover:bg-surf-gray-800/50 transition" data-track="ui.83b215c0c9.96"
          >
            <h4 className="font-semibold text-fg-white text-left">{faq.question}</h4>
            <span className="text-fg-gray-muted">{expandedId === faq.id ? '−' : '+'}</span>
          </button>
          {expandedId === faq.id && (
            <div className="px-4 py-3 border-t border-line-gray-800 bg-surf-gray-900/50">
              <p className="text-fg-gray text-sm" style={{ whiteSpace: 'pre-wrap' }}>{faq.answer}</p>
              <div className="flex gap-2 mt-3">
                <button className="px-3 py-1 text-sm bg-surf-gray-800 hover:bg-surf-gray-700 rounded transition" onClick={() => onEdit(faq)} data-track="ui.83b215c0c9.97">{t('businessHub.btnEdit')}</button>
                <button className="px-3 py-1 text-sm bg-red-500/10 hover:bg-red-500/20 text-fg-red-muted rounded transition" onClick={() => onDelete(faq)} data-track="ui.83b215c0c9.98">{t('businessHub.btnDelete')}</button>
              </div>
            </div>
          )}
        </div>
      ))}
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.99">
        {t('businessHub.addFAQ')}
      </button>
    </div>
  );
}

export function HoursTab({ hours, businessId, onEdit }) {
  const { t } = useTranslation();
  const days = [t('businessHub.daysSunday'), t('businessHub.daysMonday'), t('businessHub.daysTuesday'), t('businessHub.daysWednesday'), t('businessHub.daysThursday'), t('businessHub.daysFriday'), t('businessHub.daysSaturday')];
  const list = Array.isArray(hours) ? hours : [];

  return (
    <div className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-6">
      <div className="flex justify-between items-center mb-6">
        <h3 className="text-lg font-semibold text-fg-white">{t('businessHub.businessHours')}</h3>
        <button className="bh-btn sm" onClick={onEdit} data-track="ui.83b215c0c9.100">{t('businessHub.btnEdit')}</button>
      </div>
      <div className="space-y-4">
        {[0, 1, 2, 3, 4, 5, 6].map(dayNum => {
          const dayHours = list.find(h => h.day_of_week === dayNum);
          return (
            <div key={dayNum} className="flex items-center justify-between p-4 bg-surf-gray-800/50 rounded-lg">
              <span className="font-medium text-fg-gray min-w-[100px]">{days[dayNum]}</span>
              {dayHours?.is_closed ? (
                <span className="text-fg-gray-muted italic">{t('businessHub.closed')}</span>
              ) : (
                <span className="text-fg-gray">
                  {dayHours?.start_time || '-'} – {dayHours?.end_time || '-'}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

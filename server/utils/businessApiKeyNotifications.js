'use strict';

// Group 19 slice 4 (G19-A15, D-1376): the business owner is told when
// their API key is regenerated, so a rotation they did not make is
// visible. Copy is localized for the five shipped locales; the type is
// registered with the notification catalog so owners can opt out per
// type in Settings.
const businessApiKeyNotifications = {
  business_api_key_regenerated: {
    title: { en: 'Your business API key was regenerated', es: 'Se regeneró la clave API de tu negocio', fr: 'Votre clé API professionnelle a été régénérée', ht: 'Yo rejere kle API biznis ou a', ar: 'تمت إعادة إنشاء مفتاح API الخاص بنشاطك التجاري' },
    body: { en: 'A new API key was created for your business. The previous key keeps working for 24 hours, then stops. If you did not make this change, revoke the key from your integrations and contact support.', es: 'Se creó una nueva clave API para tu negocio. La clave anterior sigue funcionando 24 horas y luego deja de funcionar. Si no hiciste este cambio, revoca la clave desde tus integraciones y contacta a soporte.', fr: 'Une nouvelle clé API a été créée pour votre entreprise. L’ancienne clé reste valable 24 heures, puis cesse de fonctionner. Si vous n’êtes pas à l’origine de ce changement, révoquez la clé depuis vos intégrations et contactez l’assistance.', ht: 'Yo kreye yon nouvo kle API pou biznis ou. Ansyen kle a ap kontinye travay pandan 24 èdtan, apre sa li sispann. Si se pa ou ki fè chanjman sa a, anile kle a nan entegrasyon ou yo epi kontakte sipò.', ar: 'تم إنشاء مفتاح API جديد لنشاطك التجاري. يستمر المفتاح السابق في العمل لمدة 24 ساعة ثم يتوقف. إذا لم تقم بهذا التغيير، ألغِ المفتاح من تكاملاتك وتواصل مع الدعم.' },
  },
};

module.exports = { businessApiKeyNotifications };

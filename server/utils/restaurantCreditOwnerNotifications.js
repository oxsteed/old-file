'use strict';

// R-6: the restaurant owner is told when Credit approval, reserve funding
// and top-up decisions change. Copy is localized for the five shipped
// locales; types are registered with the notification catalog so owners can
// opt out per type in Settings.
const restaurantCreditOwnerNotifications = {
  restaurant_credit_approved: {
    title: { en: 'Restaurant Credit approved', es: 'Restaurant Credit aprobado', fr: 'Restaurant Credit approuvé', ht: 'Restaurant Credit apwouve', ar: 'تمت الموافقة على Restaurant Credit' },
    body: { en: 'Your restaurant was approved for OxSteed Credit. Open Restaurant Credit to see how to fund your reserve.', es: 'Tu restaurante fue aprobado para OxSteed Credit. Abre Restaurant Credit para ver cómo fondear tu reserva.', fr: 'Votre restaurant a été approuvé pour OxSteed Credit. Ouvrez Restaurant Credit pour voir comment alimenter votre réserve.', ht: 'Restoran ou an apwouve pou OxSteed Credit. Louvri Restaurant Credit pou wè kijan pou finanse rezèv ou a.', ar: 'تمت الموافقة على مطعمك لاستخدام OxSteed Credit. افتح Restaurant Credit لمعرفة كيفية تمويل احتياطيك.' },
  },
  restaurant_credit_suspended: {
    title: { en: 'Restaurant Credit suspended', es: 'Restaurant Credit suspendido', fr: 'Restaurant Credit suspendu', ht: 'Restaurant Credit sispann', ar: 'تم تعليق Restaurant Credit' },
    body: { en: 'New Credit use at your restaurant is paused. Open Restaurant Credit for the reason and next steps.', es: 'El nuevo uso de Credit en tu restaurante está en pausa. Abre Restaurant Credit para ver el motivo y los siguientes pasos.', fr: 'Les nouvelles utilisations de Credit dans votre restaurant sont suspendues. Ouvrez Restaurant Credit pour le motif et les prochaines étapes.', ht: 'Nouvo itilizasyon Credit nan restoran ou a sispann. Louvri Restaurant Credit pou wè rezon an ak pwochen etap yo.', ar: 'تم إيقاف الاستخدام الجديد لـ Credit في مطعمك مؤقتاً. افتح Restaurant Credit لمعرفة السبب والخطوات التالية.' },
  },
  restaurant_credit_revoked: {
    title: { en: 'Restaurant Credit revoked', es: 'Restaurant Credit revocado', fr: 'Restaurant Credit révoqué', ht: 'Restaurant Credit revoke', ar: 'تم إلغاء Restaurant Credit' },
    body: { en: 'Your restaurant no longer has OxSteed Credit approval. A 30-day grace period applies; open Restaurant Credit for details.', es: 'Tu restaurante ya no tiene aprobación de OxSteed Credit. Se aplica un período de gracia de 30 días; abre Restaurant Credit para ver los detalles.', fr: 'Votre restaurant n’a plus l’approbation OxSteed Credit. Un délai de grâce de 30 jours s’applique ; ouvrez Restaurant Credit pour les détails.', ht: 'Restoran ou pa gen apwobasyon OxSteed Credit ankò. Gen yon peryòd gras 30 jou; louvri Restaurant Credit pou wè detay yo.', ar: 'لم يعد لمطعمك موافقة OxSteed Credit. تُطبَّق فترة سماح مدتها 30 يوماً؛ افتح Restaurant Credit للتفاصيل.' },
  },
  restaurant_credit_funding_verified: {
    title: { en: 'Credit funding verified', es: 'Fondeo de Credit verificado', fr: 'Financement Credit vérifié', ht: 'Finansman Credit verifye', ar: 'تم التحقق من تمويل Credit' },
    body: { en: 'Your manual funding proof was verified and your Credit reserve was funded.', es: 'Tu comprobante de fondeo manual fue verificado y tu reserva de Credit quedó fondeada.', fr: 'Votre preuve de financement manuel a été vérifiée et votre réserve Credit est alimentée.', ht: 'Prèv finansman manyèl ou a verifye epi rezèv Credit ou a finanse.', ar: 'تم التحقق من إثبات التمويل اليدوي الخاص بك وتم تمويل احتياطي Credit.' },
  },
  restaurant_credit_funding_rejected: {
    title: { en: 'Credit funding proof rejected', es: 'Comprobante de fondeo de Credit rechazado', fr: 'Preuve de financement Credit refusée', ht: 'Prèv finansman Credit rejte', ar: 'تم رفض إثبات تمويل Credit' },
    body: { en: 'Your manual funding proof was not accepted. Open Restaurant Credit to submit a new proof or contact support.', es: 'Tu comprobante de fondeo manual no fue aceptado. Abre Restaurant Credit para enviar uno nuevo o contactar a soporte.', fr: 'Votre preuve de financement manuel n’a pas été acceptée. Ouvrez Restaurant Credit pour en soumettre une nouvelle ou contactez le support.', ht: 'Prèv finansman manyèl ou a pa aksepte. Louvri Restaurant Credit pou soumèt yon nouvo prèv oswa kontakte sipò.', ar: 'لم يتم قبول إثبات التمويل اليدوي الخاص بك. افتح Restaurant Credit لإرسال إثبات جديد أو تواصل مع الدعم.' },
  },
  restaurant_credit_topup_credited: {
    title: { en: 'Credit top-up received', es: 'Recarga de Credit recibida', fr: 'Recharge Credit reçue', ht: 'Rechaj Credit resevwa', ar: 'تم استلام شحن Credit' },
    body: { en: 'Your Credit reserve top-up was confirmed and added to your reserve.', es: 'La recarga de tu reserva de Credit fue confirmada y se añadió a tu reserva.', fr: 'La recharge de votre réserve Credit a été confirmée et ajoutée à votre réserve.', ht: 'Rechaj rezèv Credit ou a konfime epi ajoute nan rezèv ou a.', ar: 'تم تأكيد شحن احتياطي Credit الخاص بك وإضافته إلى احتياطيك.' },
  },
};

module.exports = { restaurantCreditOwnerNotifications };

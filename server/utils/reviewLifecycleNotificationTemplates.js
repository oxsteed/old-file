'use strict';

// W10.5: concrete text for lifecycle emitters, mirrored in client catalogs.
exports.reviewLifecycleNotifications = {
  "dispute_update": {
    "title": {
      "en": "New dispute message",
      "es": "Nuevo mensaje de disputa",
      "fr": "Nouveau message dans votre litige",
      "ht": "Nouvo mesaj nan diskisyon an",
      "ar": "رسالة جديدة في النزاع"
    },
    "body": {
      "en": "There is a new message in your dispute. Open it to review and reply.",
      "es": "Hay un nuevo mensaje en tu disputa. Ábrela para revisarlo y responder.",
      "fr": "Un nouveau message est disponible dans votre litige. Ouvrez-le pour le consulter et répondre.",
      "ht": "Gen yon nouvo mesaj nan diskisyon ou. Louvri l pou gade l epi reponn.",
      "ar": "توجد رسالة جديدة في نزاعك. افتحه لمراجعتها والرد عليها."
    }
  },
  "subscription_renewed": {
    "title": {
      "en": "Subscription renewed",
      "es": "Suscripción renovada",
      "fr": "Abonnement renouvelé",
      "ht": "Abònman an renouvle",
      "ar": "تم تجديد الاشتراك"
    },
    "body": {
      "en": "Your subscription payment was received. Review your billing details.",
      "es": "Recibimos el pago de tu suscripción. Revisa los detalles de facturación.",
      "fr": "Le paiement de votre abonnement a été reçu. Consultez vos informations de facturation.",
      "ht": "Nou resevwa peman abònman ou. Gade detay fakti ou.",
      "ar": "تم استلام دفعة اشتراكك. راجع تفاصيل الفوترة."
    }
  },
  "subscription_cancelled": {
    "title": {
      "en": "Subscription cancelled",
      "es": "Suscripción cancelada",
      "fr": "Abonnement résilié",
      "ht": "Abònman an anile",
      "ar": "تم إلغاء الاشتراك"
    },
    "body": {
      "en": "Your subscription has ended. Review your plan and billing options.",
      "es": "Tu suscripción ha terminado. Revisa tu plan y las opciones de facturación.",
      "fr": "Votre abonnement a pris fin. Consultez votre formule et vos options de facturation.",
      "ht": "Abònman ou fini. Gade plan ou ak opsyon peman yo.",
      "ar": "انتهى اشتراكك. راجع خطتك وخيارات الفوترة."
    }
  },
  "subscription_past_due": {
    "title": {
      "en": "Subscription payment overdue",
      "es": "Pago de suscripción pendiente",
      "fr": "Paiement de l’abonnement en retard",
      "ht": "Peman abònman an anreta",
      "ar": "دفعة الاشتراك متأخرة"
    },
    "body": {
      "en": "We could not collect your subscription payment. Review your payment method.",
      "es": "No pudimos cobrar tu suscripción. Revisa tu método de pago.",
      "fr": "Nous n’avons pas pu encaisser votre abonnement. Vérifiez votre moyen de paiement.",
      "ht": "Nou pa t kapab resevwa peman abònman ou. Verifye mwayen peman ou.",
      "ar": "تعذّر تحصيل دفعة اشتراكك. راجع طريقة الدفع."
    }
  },
  "payment_failed": {
    "title": {
      "en": "Payment failed",
      "es": "Pago fallido",
      "fr": "Échec du paiement",
      "ht": "Peman an echwe",
      "ar": "فشل الدفع"
    },
    "body": {
      "en": "Your card payment could not be completed. Open the order or job to review payment options.",
      "es": "No se pudo completar tu pago con tarjeta. Abre el pedido o trabajo para revisar las opciones de pago.",
      "fr": "Votre paiement par carte n’a pas abouti. Ouvrez la commande ou la mission pour consulter les options de paiement.",
      "ht": "Peman kat ou pa t kapab fèt. Louvri kòmann nan oswa travay la pou gade opsyon peman yo.",
      "ar": "تعذّر إكمال الدفع ببطاقتك. افتح الطلب أو المهمة لمراجعة خيارات الدفع."
    }
  },
  // G13-N1: a Stripe-paid top-up parked as requires_attention notifies
  // its customer. The template title is the only title the notice gets
  // (the send site passes none), and the body names the held payment.
  "credit_topup_requires_attention": {
    "title": {
      "en": "Top-up needs attention",
      "es": "La recarga necesita atención",
      "fr": "La recharge nécessite votre attention",
      "ht": "Rechaj la bezwen atansyon",
      "ar": "الشحن يحتاج إلى انتباه"
    },
    "body": {
      "en": "We received your payment but could not add it to your balance yet. Our team has been alerted and is looking into it. Open your Credit page for details.",
      "es": "Recibimos tu pago, pero aún no pudimos sumarlo a tu saldo. Nuestro equipo ya fue avisado y lo está revisando. Abre tu página de Credit para ver los detalles.",
      "fr": "Nous avons reçu votre paiement, mais nous n'avons pas encore pu l'ajouter à votre solde. Notre équipe a été alertée et examine la situation. Ouvrez votre page Credit pour voir les détails.",
      "ht": "Nou te resevwa peman ou, men nou poko ka ajoute l sou balans ou. Ekip nou an deja avèti epi l ap gade sa. Louvri paj Credit ou pou w wè detay yo.",
      "ar": "تلقينا دفعتك لكننا لم نتمكن من إضافتها إلى رصيدك بعد. تم تنبيه فريقنا وهو يبحث في الأمر. افتح صفحة Credit الخاصة بك لعرض التفاصيل."
    }
  }
};

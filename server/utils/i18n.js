const T = {
  ...require('./customer360NotificationCopy').customer360Notifications,
  ...require('./learnReviewCopy').learnReviewNotifications,
  ...require('./reviewW11NotificationTemplates').reviewW11Notifications,
  ...require('./reviewLifecycleNotificationTemplates').reviewLifecycleNotifications,
  ...require('./mediaCreatorNotifications').creatorNotifications,
  ...require('./restaurantCreditOwnerNotifications').restaurantCreditOwnerNotifications,
  // Group 19 slice 4 (D-1376): business API-key regeneration notice.
  ...require('./businessApiKeyNotifications').businessApiKeyNotifications,
  ...require('./disputeNotificationTemplates').disputeNotifications,
  // Slice C (G18-A6/A7, Q11): escalation, callback, and queue notices.
  ...require('./sliceCNotificationTemplates').sliceCNotifications,
  // Slice E (S-C2, D-1877): fallback titles for untitled catalog types.
  ...require('./groups56SliceENotificationTemplates').groups56SliceENotifications,
  // G11 rental lifecycle notices (D-603 onwards).
  ...require('./toolRentalNotificationTemplates').toolRentalNotifications,
  // Analytics platform, Phase 2 Item 9: metric threshold alert titles.
  ...require('./metricAlertNotificationCopy').metricAlertNotifications,
  affiliate_payout_processed: {
    title: {
      en: 'Affiliate payout #{payoutId} processed',
      fr: 'Paiement d’affiliation nº {payoutId} traité',
      es: 'Pago de afiliado n.º {payoutId} procesado',
      ht: 'Peman afilye #{payoutId} trete',
      ar: 'تمت معالجة دفعة الشريك رقم {payoutId}',
    },
    body: {
      en: 'Your affiliate payout was processed and sent to your Stripe account. Open your affiliate dashboard to see the details.',
      fr: 'Votre paiement d’affiliation a été traité et envoyé sur votre compte Stripe. Ouvrez votre tableau de bord d’affiliation pour voir les détails.',
      es: 'Tu pago de afiliado se procesó y se envió a tu cuenta de Stripe. Abre tu panel de afiliado para ver los detalles.',
      ht: 'Peman afilye ou an trete epi yo voye l sou kont Stripe ou. Louvri tablodbò afilye ou pou wè detay yo.',
      ar: 'تمت معالجة دفعتك كشريك وإرسالها إلى حسابك في Stripe. افتح لوحة تحكم الشريك لعرض التفاصيل.',
    },
  },
  affiliate_payout_voided: {
    title: {
      en: 'Affiliate payout #{payoutId} adjusted',
      fr: 'Paiement d’affiliation nº {payoutId} ajusté',
      es: 'Pago de afiliado n.º {payoutId} ajustado',
      ht: 'Peman afilye #{payoutId} ajiste',
      ar: 'تم تعديل دفعة الشريك رقم {payoutId}',
    },
    body: {
      en: 'A refund voided {voidedCount} commission(s) in your affiliate payout. Open your affiliate dashboard to see the updated total.',
      fr: 'Un remboursement a annulé {voidedCount} commission(s) de votre paiement d’affiliation. Ouvrez votre tableau de bord d’affiliation pour voir le total mis à jour.',
      es: 'Un reembolso anuló {voidedCount} comisión(es) de tu pago de afiliado. Abre tu panel de afiliado para ver el total actualizado.',
      ht: 'Yon ranbousman anile {voidedCount} komisyon nan peman afilye ou. Louvri tablodbò afilye ou pou wè total ki ajou a.',
      ar: 'ألغى استرداد {voidedCount} عمولة من دفعتك كشريك. افتح لوحة تحكم الشريك لعرض الإجمالي المحدّث.',
    },
  },
  // Slice 6e (D-834): the buyer hears when the supplier accepts or
  // declines their marketplace order. The decline body carries the
  // supplier's stored reason, never a generated one.
  supplier_order_accepted: {
    title: {
      en: 'Your order #{orderId} was accepted',
      fr: 'Votre commande nº {orderId} a été acceptée',
      es: 'Tu pedido n.º {orderId} fue aceptado',
      ht: 'Kòmand ou #{orderId} te aksepte',
      ar: 'تم قبول طلبك رقم {orderId}',
    },
    body: {
      en: 'The supplier accepted your order and will prepare it for fulfillment. Open your order to follow its progress.',
      fr: 'Le fournisseur a accepté votre commande et va la préparer pour l’expédition. Ouvrez votre commande pour suivre son avancement.',
      es: 'El proveedor aceptó tu pedido y lo preparará para su envío. Abre tu pedido para seguir su progreso.',
      ht: 'Founisè a aksepte kòmand ou a epi l ap prepare l pou livrezon. Louvri kòmand ou a pou w swiv pwogrè li.',
      ar: 'قبل المورّد طلبك وسيجهزه للتنفيذ. افتح طلبك لمتابعة تقدمه.',
    },
  },
  supplier_order_declined: {
    title: {
      en: 'Your order #{orderId} was declined',
      fr: 'Votre commande nº {orderId} a été refusée',
      es: 'Tu pedido n.º {orderId} fue rechazado',
      ht: 'Kòmand ou #{orderId} te refize',
      ar: 'تم رفض طلبك رقم {orderId}',
    },
    body: {
      en: 'The supplier declined your order. Open your order to see the reason and what happens next.',
      fr: 'Le fournisseur a refusé votre commande. Ouvrez votre commande pour voir le motif et la suite.',
      es: 'El proveedor rechazó tu pedido. Abre tu pedido para ver el motivo y los próximos pasos.',
      ht: 'Founisè a refize kòmand ou a. Louvri kòmand ou a pou wè rezon an ak sa k ap pase apre.',
      ar: 'رفض المورّد طلبك. افتح طلبك لعرض السبب وما سيحدث بعد ذلك.',
    },
  },
  // Slice 6f (D-838): the buyer hears when the supplier ships their
  // marketplace order, with the tracking number when one was provided.
  supplier_order_shipped: {
    title: {
      en: 'Your order #{orderId} has shipped',
      fr: 'Votre commande nº {orderId} a été expédiée',
      es: 'Tu pedido n.º {orderId} fue enviado',
      ht: 'Kòmand ou #{orderId} te voye',
      ar: 'تم شحن طلبك رقم {orderId}',
    },
    body: {
      en: 'The supplier shipped your order. Open your order to see the tracking number.',
      fr: 'Le fournisseur a expédié votre commande. Ouvrez votre commande pour voir le numéro de suivi.',
      es: 'El proveedor envió tu pedido. Abre tu pedido para ver el número de seguimiento.',
      ht: 'Founisè a voye kòmand ou a. Louvri kòmand ou a pou w wè nimewo swivi a.',
      ar: 'شحن المورّد طلبك. افتح طلبك لعرض رقم التتبع.',
    },
  },
  // G15-B17: pickup orders are ready, never shipped.
  learn_mentor_matched: {
    title: {
      en: 'A learner matched with you as mentor',
      fr: 'Un apprenant vous a choisi comme mentor',
      es: 'Un estudiante te eligió como mentor',
      ht: 'Yon elèv chwazi w kòm mantò',
      ar: 'اختارك متعلم كمرشد',
    },
    body: {
      en: 'Open Learn to see your new mentor match.',
      fr: 'Ouvrez Learn pour voir votre nouveau jumelage mentor.',
      es: 'Abre Learn para ver tu nueva asignación de mentoría.',
      ht: 'Louvri Learn pou w wè nouvo match mantò w la.',
      ar: 'افتح التعلم لعرض تطابق الإرشاد الجديد.',
    },
  },
  learn_assessment_withdrawn: {
    title: {
      en: 'An assessment request was withdrawn',
      fr: "Une demande d'évaluation a été retirée",
      es: 'Una solicitud de evaluación fue retirada',
      ht: 'Yo retire yon demann evalyasyon',
      ar: 'تم سحب طلب تقييم',
    },
    body: {
      en: 'Open Learn to see your assessment list.',
      fr: 'Ouvrez Learn pour voir votre liste d’évaluations.',
      es: 'Abre Learn para ver tu lista de evaluaciones.',
      ht: 'Louvri Learn pou w wè lis evalyasyon w yo.',
      ar: 'افتح التعلم لعرض قائمة التقييمات.',
    },
  },
  credit_station_suspended: {
    title: {
      en: 'Your station {stationName} was suspended',
      fr: 'Votre station {stationName} a été suspendue',
      es: 'Tu estación {stationName} fue suspendida',
      ht: 'Estasyon w {stationName} te sispann',
      ar: 'تم إيقاف محطتك {stationName}',
    },
    body: {
      en: 'Open Cashback and Stations to see your station status and contact support.',
      fr: 'Ouvrez Cashback et Stations pour voir le statut de votre station et contacter le support.',
      es: 'Abre Cashback y Estaciones para ver el estado de tu estación y contactar a soporte.',
      ht: 'Louvri Cashback ak Estasyon pou w wè eta estasyon w epi kontakte sipò.',
      ar: 'افتح الاسترداد النقدي والمحطات لعرض حالة محطتك والاتصال بالدعم.',
    },
  },
  credit_station_transaction_completed: {
    title: {
      en: 'Station transaction complete at {stationName}',
      fr: 'Transaction de station terminée chez {stationName}',
      es: 'Transacción de estación completada en {stationName}',
      ht: 'Tranzaksyon estasyon fini nan {stationName}',
      ar: 'اكتملت معاملة المحطة في {stationName}',
    },
    body: {
      en: '{amount} completed. Open Cashback and Stations for the receipt.',
      fr: '{amount} terminé. Ouvrez Cashback et Stations pour le reçu.',
      es: '{amount} completado. Abre Cashback y Estaciones para el recibo.',
      ht: '{amount} fini. Louvri Cashback ak Estasyon pou resi a.',
      ar: 'اكتمل {amount}. افتح الاسترداد النقدي والمحطات للإيصال.',
    },
  },
  credit_station_reversal_requested: {
    title: {
      en: 'Station reversal waiting at {stationName}',
      fr: 'Annulation de station en attente chez {stationName}',
      es: 'Reversión de estación en espera en {stationName}',
      ht: 'Anilasyon estasyon ap tann nan {stationName}',
      ar: 'إلغاء معاملة المحطة بانتظار التأكيد في {stationName}',
    },
    body: {
      en: 'A same-day reversal of {amount} needs both parties to confirm.',
      fr: 'Une annulation le même jour de {amount} doit être confirmée par les deux parties.',
      es: 'Una reversión el mismo día de {amount} necesita la confirmación de ambas partes.',
      ht: 'Yon anilasyon menm jou pou {amount} bezwen konfimasyon toulede pati yo.',
      ar: 'يحتاج إلغاء {amount} في نفس اليوم إلى تأكيد الطرفين.',
    },
  },
  credit_station_reversal_completed: {
    title: {
      en: 'Station reversal complete at {stationName}',
      fr: 'Annulation de station terminée chez {stationName}',
      es: 'Reversión de estación completada en {stationName}',
      ht: 'Anilasyon estasyon fini nan {stationName}',
      ar: 'اكتمل إلغاء معاملة المحطة في {stationName}',
    },
    body: {
      en: '{amount} was reversed. Open Cashback and Stations for the receipt.',
      fr: '{amount} a été annulé. Ouvrez Cashback et Stations pour le reçu.',
      es: '{amount} fue revertido. Abre Cashback y Estaciones para el recibo.',
      ht: 'Yo anile {amount}. Louvri Cashback ak Estasyon pou resi a.',
      ar: 'تم إلغاء {amount}. افتح الاسترداد النقدي والمحطات للإيصال.',
    },
  },
  statement_report_updated: {
    title: {
      en: 'Your statement report was updated',
      fr: 'Votre signalement de relevé a été mis à jour',
      es: 'Tu informe de estado de cuenta fue actualizado',
      ht: 'Rapò deklarasyon w lan te mete ajou',
      ar: 'تم تحديث تقرير كشف حسابك',
    },
    body: {
      en: 'Open your statements to see the outcome of your report.',
      fr: 'Ouvrez vos relevés pour voir le résultat de votre signalement.',
      es: 'Abre tus estados de cuenta para ver el resultado de tu informe.',
      ht: 'Louvri deklarasyon w yo pou w wè rezilta rapò w la.',
      ar: 'افتح كشوف حسابك لعرض نتيجة تقريرك.',
    },
  },
  supplier_order_ready: {
    title: {
      en: 'Your order #{orderId} is ready for pickup',
      fr: 'Votre commande nº {orderId} est prête à retirer',
      es: 'Tu pedido n.º {orderId} está listo para recoger',
      ht: 'Kòmand ou #{orderId} pare pou w vin pran l',
      ar: 'طلبك رقم {orderId} جاهز للاستلام',
    },
    body: {
      en: 'The supplier marked your order ready for pickup. Open your order for pickup details.',
      fr: 'Le fournisseur a marqué votre commande prête à retirer. Ouvrez votre commande pour les détails du retrait.',
      es: 'El proveedor marcó tu pedido listo para recoger. Abre tu pedido para ver los detalles de recogida.',
      ht: 'Founisè a make kòmand ou a pare pou w vin pran l. Louvri kòmand ou a pou detay yo.',
      ar: 'وضع المورّد علامة على طلبك بأنه جاهز للاستلام. افتح طلبك لعرض تفاصيل الاستلام.',
    },
  },
  // Slice 6f (D-841): the buyer hears when the supplier flags a delay
  // on their marketplace order.
  supplier_order_delayed: {
    title: {
      en: 'Your order #{orderId} is delayed',
      fr: 'Votre commande nº {orderId} est retardée',
      es: 'Tu pedido n.º {orderId} se retrasó',
      ht: 'Kòmand ou #{orderId} an reta',
      ar: 'تأخر طلبك رقم {orderId}',
    },
    body: {
      en: 'The supplier flagged a delay on your order. Open your order to see why and what happens next.',
      fr: 'Le fournisseur a signalé un retard sur votre commande. Ouvrez votre commande pour voir pourquoi et la suite.',
      es: 'El proveedor marcó un retraso en tu pedido. Abre tu pedido para ver por qué y los próximos pasos.',
      ht: 'Founisè a make yon reta sou kòmand ou a. Louvri kòmand ou a pou wè poukisa ak sa k ap pase apre.',
      ar: 'أبلغ المورّد عن تأخير في طلبك. افتح طلبك لعرض السبب وما سيحدث بعد ذلك.',
    },
  },
  // Slice 6h (790, D-870): a resolved return notifies the buyer. One
  // type for all three outcomes; the body is parameterized through the
  // S-19 shape (data.params.outcome, localized through
  // returnOutcomeName), so the outcome and the next step stay in the
  // recipient's language. No amounts: the email carries only an
  // authenticated link to the order.
  supplier_return_resolved: {
    title: {
      en: 'Your return was resolved',
      fr: 'Votre retour a été résolu',
      es: 'Tu devolución fue resuelta',
      ht: 'Retou ou a te rezoud',
      ar: 'تمت معالجة طلب الإرجاع الخاص بك',
    },
    body: {
      en: 'Your return for order #{orderId} was {{outcome}}',
      fr: 'Votre retour pour la commande nº {orderId} a été {{outcome}}',
      es: 'Tu devolución del pedido n.º {orderId} fue {{outcome}}',
      ht: 'Retou ou pou kòmand #{orderId} te {{outcome}}',
      ar: 'تمت معالجة إرجاعك للطلب رقم {orderId}: {{outcome}}',
    },
  },
  // G15-B3 (D-906): the supplier hears when the buyer ships an approved
  // return back. The tracking number travels in the data, not the copy:
  // it is empty until the buyer provides one.
  supplier_return_shipped_back: {
    title: {
      en: 'Buyer shipped the return back',
      fr: 'L’acheteur a renvoyé le retour',
      es: 'El comprador envió la devolución',
      ht: 'Achtè a voye retou a tounen',
      ar: 'أعاد المشتري شحن المرتجع',
    },
    body: {
      en: 'The buyer shipped the return for order #{orderId} back. Open the order to confirm receipt when it arrives.',
      fr: 'L’acheteur a renvoyé le retour de la commande nº {orderId}. Ouvrez la commande pour confirmer la réception à son arrivée.',
      es: 'El comprador envió de vuelta la devolución del pedido n.º {orderId}. Abre el pedido para confirmar la recepción cuando llegue.',
      ht: 'Achtè a voye retou pou kòmand #{orderId} tounen. Louvri kòmand lan pou konfime resepsyon an lè l rive.',
      ar: 'أعاد المشتري شحن مرتجع الطلب رقم {orderId}. افتح الطلب لتأكيد الاستلام عند وصوله.',
    },
  },
  // G15-B3 (D-906): the once-only nudge for an approved return that sits
  // unshipped for a week. One event, link to the order.
  supplier_return_ship_reminder: {
    title: {
      en: 'Your approved return is waiting to be shipped',
      fr: 'Votre retour approuvé attend d’être renvoyé',
      es: 'Tu devolución aprobada espera ser enviada',
      ht: 'Retou ou ki apwouve a ap tann pou yo voye l',
      ar: 'إرجاعك المعتمد بانتظار الشحن',
    },
    body: {
      en: 'Your return for order #{orderId} was approved over a week ago and is still waiting to be shipped back. Open your order to ship it.',
      fr: 'Votre retour pour la commande nº {orderId} a été approuvé il y a plus d’une semaine et attend toujours d’être renvoyé. Ouvrez votre commande pour le renvoyer.',
      es: 'Tu devolución del pedido n.º {orderId} fue aprobada hace más de una semana y sigue esperando ser enviada. Abre tu pedido para enviarla.',
      ht: 'Retou ou pou kòmand #{orderId} te apwouve gen plis pase yon semèn epi l ap tann pou yo voye l tounen. Louvri kòmand ou a pou voye l.',
      ar: 'تمت الموافقة على إرجاعك للطلب رقم {orderId} قبل أكثر من أسبوع وما زال بانتظار الشحن. افتح طلبك لشحنه.',
    },
  },
  // Slice 7b (800, D-882): the partner hears when their program closes.
  // No parameters: the program type is not named, and the body states
  // the one fact that matters afterward — the statements stay available.
  affiliate_program_closed: {
    title: {
      en: 'Your affiliate program was closed',
      fr: 'Votre programme affilié a été fermé',
      es: 'Tu programa de afiliados fue cerrado',
      ht: 'Pwogram afilye ou a te fèmen',
      ar: 'تم إغلاق برنامج الشراكة الخاص بك',
    },
    body: {
      en: 'Your affiliate program was closed. Your statements stay available.',
      fr: 'Votre programme affilié a été fermé. Vos relevés restent disponibles.',
      es: 'Tu programa de afiliados fue cerrado. Tus estados de cuenta siguen disponibles.',
      ht: 'Pwogram afilye ou a te fèmen. Releve ou yo rete disponib.',
      ar: 'تم إغلاق برنامج الشراكة الخاص بك. وستظل كشوفات حسابك متاحة.',
    },
  },
  // Slice 6e (D-837): the operations admins hear when a supplier
  // escalates a stuck order.
  supplier_order_escalated: {
    title: {
      en: 'Supplier escalated order #{orderId}',
      fr: 'Le fournisseur a transmis la commande nº {orderId}',
      es: 'El proveedor escaló el pedido n.º {orderId}',
      ht: 'Founisè a voye kòmand #{orderId} bay sipò',
      ar: 'صعّد المورّد الطلب رقم {orderId}',
    },
    body: {
      en: 'A supplier escalated an order that is stuck. Open the affiliate queues to review it.',
      fr: 'Un fournisseur a transmis une commande bloquée. Ouvrez les files affiliées pour l’examiner.',
      es: 'Un proveedor escaló un pedido atascado. Abre las colas de afiliados para revisarlo.',
      ht: 'Yon founisè voye yon kòmand ki bloke bay sipò. Louvri fil afilye yo pou w revize l.',
      ar: 'صعّد مورّد طلباً متعثراً. افتح قوائم الشركاء لمراجعته.',
    },
  },
  // G15-A7 (D-904): an admin decision on a correction request, a
  // statement dispute, or a supplier escalation notifies the requester.
  // The decision names its outcome through the S-19 shape
  // (data.params.decision, approved/denied/resolved so the word
  // localizes through staffDecisionName). The escalation has a single
  // outcome, so its body is fixed text.
  affiliate_correction_request_created: {
    title: {
      en: 'Correction request needs review',
      fr: 'Demande de correction à examiner',
      es: 'Solicitud de corrección por revisar',
      ht: 'Demann koreksyon bezwen revizyon',
      ar: 'طلب التصحيح يحتاج إلى مراجعة',
    },
    body: {
      en: 'A partner filed a referral correction request. Open the affiliate queues to review it.',
      fr: 'Un partenaire a déposé une demande de correction de parrainage. Ouvrez les files affiliées pour l\u2019examiner.',
      es: 'Un socio presentó una solicitud de corrección de referidos. Abre las colas de afiliados para revisarla.',
      ht: 'Yon patnè depoze yon demann koreksyon referans. Louvri ke afilye yo pou revize l.',
      ar: 'قدّم شريك طلب تصحيح إحالة. افتح قوائم الشركاء لمراجعته.',
    },
  },
  affiliate_statement_dispute_created: {
    title: {
      en: 'Statement dispute needs review',
      fr: 'Litige de relevé à examiner',
      es: 'Disputa de estado de cuenta por revisar',
      ht: 'Diskisyon releve bezwen revizyon',
      ar: 'نزاع كشف الحساب يحتاج إلى مراجعة',
    },
    body: {
      en: 'A partner disputed a payout statement. Open the affiliate queues to review it.',
      fr: 'Un partenaire conteste un relevé de versement. Ouvrez les files affiliées pour l\u2019examiner.',
      es: 'Un socio disputó un estado de cuenta de pago. Abre las colas de afiliados para revisarlo.',
      ht: 'Yon patnè konteste yon releve peman. Louvri ke afilye yo pou revize l.',
      ar: 'اعترض شريك على كشف حساب دفع. افتح قوائم الشركاء لمراجعته.',
    },
  },
  affiliate_correction_request_decided: {
    title: {
      en: 'Correction request decided',
      fr: 'Demande de correction décidée',
      es: 'Solicitud de corrección decidida',
      ht: 'Demann koreksyon deside',
      ar: 'تم البت في طلب التصحيح',
    },
    body: {
      en: 'Your correction request was {{decision}}. Open your affiliate dashboard to see the decision.',
      fr: 'Votre demande de correction a été {{decision}}. Ouvrez votre tableau de bord affilié pour voir la décision.',
      es: 'Tu solicitud de corrección fue {{decision}}. Abre tu panel de afiliados para ver la decisión.',
      ht: 'Demann koreksyon ou a te {{decision}}. Louvri tablodbò afilye ou pou wè desizyon an.',
      ar: 'طلب التصحيح الخاص بك {{decision}}. افتح لوحة تحكم الشركاء لعرض القرار.',
    },
  },
  affiliate_statement_dispute_decided: {
    title: {
      en: 'Statement dispute decided',
      fr: 'Litige de relevé décidé',
      es: 'Disputa de estado de cuenta decidida',
      ht: 'Diskisyon releve deside',
      ar: 'تم البت في نزاع كشف الحساب',
    },
    body: {
      en: 'Your statement dispute was {{decision}}. Open your affiliate dashboard to see the decision.',
      fr: 'Votre litige de relevé a été {{decision}}. Ouvrez votre tableau de bord affilié pour voir la décision.',
      es: 'Tu disputa de estado de cuenta fue {{decision}}. Abre tu panel de afiliados para ver la decisión.',
      ht: 'Diskisyon releve ou a te {{decision}}. Louvri tablodbò afilye ou pou wè desizyon an.',
      ar: 'نزاع كشف الحساب الخاص بك {{decision}}. افتح لوحة تحكم الشركاء لعرض القرار.',
    },
  },
  affiliate_disputed_commission_decided: {
    title: {
      en: 'Held commission decided',
      fr: 'Commission retenue décidée',
      es: 'Comisión retenida decidida',
      ht: 'Komisyon yo te kenbe a deside',
      ar: 'تم البت في العمولة المحتجزة',
    },
    body: {
      en: 'A held commission was {{decision}} after review. Open your affiliate dashboard to see the decision.',
      fr: 'Une commission retenue a été {{decision}} après examen. Ouvrez votre tableau de bord affilié pour voir la décision.',
      es: 'Una comisión retenida fue {{decision}} después de la revisión. Abre tu panel de afiliados para ver la decisión.',
      ht: 'Yon komisyon yo te kenbe te {{decision}} apre revizyon. Louvri tablodbò afilye ou pou wè desizyon an.',
      ar: 'تم {{decision}} عمولة محتجزة بعد المراجعة. افتح لوحة تحكم الشركاء لعرض القرار.',
    },
  },
  supplier_order_escalation_resolved: {
    title: {
      en: 'Escalation resolved',
      fr: 'Escalade résolue',
      es: 'Escalación resuelta',
      ht: 'Eskalasyon rezoud',
      ar: 'تمت تسوية التصعيد',
    },
    body: {
      en: 'Your escalated order was reviewed and resolved. Open your affiliate dashboard to see the outcome.',
      fr: 'Votre commande transmise a été examinée et résolue. Ouvrez votre tableau de bord affilié pour voir le résultat.',
      es: 'Tu pedido escalado fue revisado y resuelto. Abre tu panel de afiliados para ver el resultado.',
      ht: 'Kòmand ou te voye bay sipò a te revize epi rezoud. Louvri tablodbò afilye ou pou wè rezilta a.',
      ar: 'تمت مراجعة طلبك المصعّد وتسويته. افتح لوحة تحكم الشركاء لعرض النتيجة.',
    },
  },
  media_follow: {
    title: {
      en: 'New Media follower',
      es: 'Nuevo seguidor de Media',
      fr: 'Nouvel abonné Media',
      ht: 'Nouvo moun k ap swiv ou sou Media',
      ar: 'متابع جديد على Media',
    },
    body: {
      en: 'Someone followed your OxSteed Media account.',
      es: 'Alguien siguió tu cuenta de OxSteed Media.',
      fr: 'Quelqu’un a suivi votre compte OxSteed Media.',
      ht: 'Yon moun kòmanse swiv kont OxSteed Media ou a.',
      ar: 'تابع شخص ما حسابك على OxSteed Media.',
    },
  },
  oxsteed_credit_card_security: {
    title: { en: 'OxSteed Credit card security', es: 'Seguridad de tarjeta OxSteed Credit', fr: 'Sécurité de la carte OxSteed Credit', ht: 'Sekirite kat OxSteed Credit', ar: 'أمان بطاقة OxSteed Credit' },
    body: {
      en: 'Review recent card security activity. If this was not you, contact support immediately.',
      es: 'Revisa la actividad de seguridad de tu tarjeta. Si no fuiste tú, contacta con soporte de inmediato.',
      fr: 'Consultez les dernières activités de sécurité de votre carte. Si vous ne les reconnaissez pas, contactez immédiatement le support.',
      ht: 'Revize dènye aktivite sekirite kat ou. Si se pa ou, kontakte sipò touswit.',
      ar: 'راجع نشاط أمان بطاقتك الأخير. إذا لم تقم به، فاتصل بالدعم فورًا.',
    },
  },
  // P3-1-F12: security notice when a payout destination is added or changed.
  payout_destination_changed: {
    title: {
      en: 'Payout destination changed',
      es: 'Destino de pago cambiado',
      fr: 'Destination de paiement modifiée',
      ht: 'Destinasyon peman chanje',
      ar: 'تم تغيير وجهة الدفع',
    },
    body: {
      en: 'Your payout destination was changed. If this was not you, contact support immediately.',
      es: 'Tu destino de pago fue cambiado. Si no fuiste tú, contacta con soporte de inmediato.',
      fr: 'Votre destination de paiement a été modifiée. Si vous ne les reconnaissez pas, contactez immédiatement le support.',
      ht: 'Destinasyon peman ou chanje. Si se pa ou, kontakte sipò touswit.',
      ar: 'تم تغيير وجهة الدفع الخاصة بك. إذا لم تقم بذلك، فاتصل بالدعم فورًا.',
    },
  },
  ...require('./localDeliveryNotifications').deliveryNotifications,
  ...require('./logisticsRefundNotifications').refundNotifications,
  ...require('./logisticsQuoteNotifications').quoteNotifications,
  ...require('./logisticsPaymentNotifications').paymentNotifications,
  ...require('./jobLifecycleNotificationTemplates').jobLifecycleNotifications,
  ...require('./businessTeamNotificationTemplates').businessTeamNotifications,
  ...require('./campaignReviewNotifications').campaignReviewNotifications,
  // S-19: staff membership notices (invite/removal/resend/withdraw/rehire/hired).
  ...require('./staffNotificationTemplates').staffNotifications,
  // Careers spec §11: application, interview, offer, check and invitation notices.
  ...require('./careerNotificationTemplates').careerNotifications,
  // D16: admin operational notices.
  ...require('./adminOperationalNoticeCopy').adminOperationalNotifications,
  work_agreement_signature_requested: {
    title: {
      en: 'Work agreement ready to sign',
      es: 'Acuerdo de trabajo listo para firmar',
      fr: 'Accord de travail prêt à signer',
      ht: 'Akò travay la pare pou siyen',
      ar: 'اتفاقية العمل جاهزة للتوقيع',
    },
    body: {
      en: 'The other party created or updated a work agreement for your job. Review and sign it.',
      es: 'La otra parte creó o actualizó un acuerdo de trabajo para tu trabajo. Revísalo y fírmalo.',
      fr: 'L’autre partie a créé ou modifié un accord de travail pour votre mission. Relisez-le et signez-le.',
      ht: 'Lòt pati a kreye oswa mete ajou yon akò travay pou travay ou. Revize l epi siyen l.',
      ar: 'أنشأ الطرف الآخر أو حدّث اتفاقية عمل لوظيفتك. راجعها ووقّعها.',
    },
  },
  work_agreement_proposal_signed: {
    title: {
      en: 'Work agreement signed by the other party',
      es: 'La otra parte firmó el acuerdo de trabajo',
      fr: 'L’autre partie a signé l’accord de travail',
      ht: 'Lòt pati a siyen akò travay la',
      ar: 'وقّع الطرف الآخر اتفاقية العمل',
    },
    body: {
      en: 'The other party signed the terms you proposed. Sign within 7 days, or the agreement will activate automatically on your proposed terms.',
      es: 'La otra parte firmó los términos que propusiste. Firma dentro de 7 días o el acuerdo se activará automáticamente con tus términos propuestos.',
      fr: 'L’autre partie a signé les conditions que vous avez proposées. Signez sous 7 jours, sinon l’accord s’activera automatiquement selon vos conditions proposées.',
      ht: 'Lòt pati a siyen kondisyon ou te pwopoze yo. Siyen nan 7 jou, sinon akò a ap aktive otomatikman sou kondisyon ou te pwopoze yo.',
      ar: 'وقّع الطرف الآخر على الشروط التي اقترحتها. وقّع خلال 7 أيام، وإلا سيتم تفعيل الاتفاقية تلقائيًا وفق شروطك المقترحة.',
    },
  },
  work_agreement_auto_activated: {
    title: {
      en: 'Work agreement activated',
      es: 'Acuerdo de trabajo activado',
      fr: 'Accord de travail activé',
      ht: 'Akò travay la aktive',
      ar: 'تم تفعيل اتفاقية العمل',
    },
    body: {
      en: 'The proposed terms were signed and the response window passed with no changes. The agreement is now active.',
      es: 'Los términos propuestos fueron firmados y el plazo de respuesta pasó sin cambios. El acuerdo ya está activo.',
      fr: 'Les conditions proposées ont été signées et le délai de réponse est écoulé sans modification. L’accord est désormais actif.',
      ht: 'Kondisyon yo te pwopoze yo te siyen epi delè repons lan pase san chanjman. Akò a aktive kounye a.',
      ar: 'تم توقيع الشروط المقترحة وانتهت مهلة الرد دون تغييرات. الاتفاقية نشطة الآن.',
    },
  },
  work_agreement_change_order_proposed: {
    title: {
      en: 'Change order proposed',
      es: 'Orden de cambio propuesta',
      fr: 'Avenant proposé',
      ht: 'Yo pwopoze yon chanjman',
      ar: 'تم اقتراح أمر تغيير',
    },
    body: {
      en: 'The other party proposed a change order on your work agreement. Review and decide it.',
      es: 'La otra parte propuso una orden de cambio en tu acuerdo de trabajo. Revísala y decide.',
      fr: "L'autre partie a proposé un avenant à votre accord de travail. Examinez-le et décidez.",
      ht: 'Lòt pati a pwopoze yon chanjman nan akò travay ou. Revize l epi deside.',
      ar: 'اقترح الطرف الآخر أمر تغيير في اتفاقية عملك. راجعه واتخذ قرارك.',
    },
  },
  work_agreement_change_order_decided: {
    title: {
      en: 'Change order decided',
      es: 'Orden de cambio decidida',
      fr: 'Avenant décidé',
      ht: 'Yo deside sou chanjman an',
      ar: 'تم البت في أمر التغيير',
    },
    body: {
      en: 'The other party decided the change order on your work agreement. Open the agreement to see the outcome.',
      es: 'La otra parte decidió la orden de cambio de tu acuerdo de trabajo. Abre el acuerdo para ver el resultado.',
      fr: "L'autre partie a décidé de l'avenant à votre accord de travail. Ouvrez l'accord pour voir le résultat.",
      ht: 'Lòt pati a deside sou chanjman nan akò travay ou. Louvri akò a pou w wè rezilta a.',
      ar: 'بت الطرف الآخر في أمر تغيير اتفاقية عملك. افتح الاتفاقية لترى النتيجة.',
    },
  },
  helper_portfolio_permission_requested: {
    title: {
      en: 'Portfolio permission requested',
      es: 'Permiso de portafolio solicitado',
      fr: 'Autorisation de portfolio demandée',
      ht: 'Yo mande pèmisyon pou pòtfolyo',
      ar: 'تم طلب إذن المحفظة',
    },
    body: {
      en: 'Your helper asked to show a photo from your job in their portfolio. Review and decide.',
      es: 'Tu ayudante pidió mostrar una foto de tu trabajo en su portafolio. Revisa y decide.',
      fr: 'Votre prestataire demande à montrer une photo de votre mission dans son portfolio. Examinez et décidez.',
      ht: 'Èd ou a mande pou l montre yon foto travay ou nan pòtfolyo li. Revize epi deside.',
      ar: 'طلب مساعدك عرض صورة من مهمتك في محفظته. راجع واتخذ قرارك.',
    },
  },
  helper_portfolio_permission_decided: {
    title: {
      en: 'Portfolio permission decided',
      es: 'Permiso de portafolio decidido',
      fr: 'Autorisation de portfolio décidée',
      ht: 'Yo deside sou pèmisyon pòtfolyo a',
      ar: 'تم البت في إذن المحفظة',
    },
    body: {
      en: 'A portfolio permission request on your job was decided. Open the job to see the outcome.',
      es: 'Se decidió una solicitud de permiso de portafolio en tu trabajo. Abre el trabajo para ver el resultado.',
      fr: "Une demande d'autorisation de portfolio sur votre mission a été décidée. Ouvrez la mission pour voir le résultat.",
      ht: 'Yo deside sou yon demann pèmisyon pòtfolyo sou travay ou. Louvri travay la pou w wè rezilta a.',
      ar: 'تم البت في طلب إذن محفظة على مهمتك. افتح المهمة لترى النتيجة.',
    },
  },
  bid_received: {
    title: {
      en: 'New bid on your job',
      fr: 'Nouvelle offre sur votre annonce',
      es: 'Nueva oferta en tu trabajo',
      ht: 'Yon nouvo òf sou travay ou',
      ar: 'عرض جديد على وظيفتك',
    },
    body: {
      en: 'A new bid has been placed on your job.',
      fr: 'Une nouvelle offre a été reçue sur votre annonce.',
      es: 'Se ha recibido una nueva oferta en tu trabajo.',
      ht: 'Yo resevwa yon nouvo òf sou travay ou.',
      ar: 'تم تقديم عرض جديد على وظيفتك.',
    },
  },
  bid_accepted: {
    title: {
      en: "You've been hired!",
      fr: "Vous avez été embauché(e) !",
      es: '¡Has sido contratado/a!',
      ht: 'Ou te resevwa yon travay!',
      ar: 'تمت الموافقة على عرضك!',
    },
    body: {
      en: 'Your bid was accepted by the customer.',
      fr: 'Votre offre a été acceptée par le client.',
      es: 'Tu oferta fue aceptada por el cliente.',
      ht: 'Kliyan an te aksepte òf ou.',
      ar: 'تم قبول عرضك من قبل العميل.',
    },
  },
  // G4R-A1 (D-2015): a losing bidder hears the outcome persistently.
  bid_not_selected: {
    title: {
      en: 'Another helper was hired',
      fr: 'Un autre prestataire a été choisi',
      es: 'Se contrató a otro ayudante',
      ht: 'Yo chwazi yon lòt èd',
      ar: 'تم اختيار مساعد آخر',
    },
    body: {
      en: 'The customer hired another helper for this job, so your bid was not selected.',
      fr: "Le client a choisi un autre prestataire pour cette mission, votre offre n'a donc pas été retenue.",
      es: 'El cliente contrató a otro ayudante para este trabajo, así que tu oferta no fue seleccionada.',
      ht: 'Kliyan an chwazi yon lòt èd pou travay sa a, kidonk yo pa chwazi òf ou a.',
      ar: 'اختار العميل مساعدًا آخر لهذه المهمة، لذا لم يتم اختيار عرضك.',
    },
  },
  bid_job_cancelled: {
    title: {
      en: 'Job cancelled',
      fr: 'Mission annulée',
      es: 'Trabajo cancelado',
      ht: 'Travay la anile',
      ar: 'تم إلغاء المهمة',
    },
    body: {
      en: 'This job was cancelled, so your bid is closed.',
      fr: 'Cette mission a été annulée, votre offre est donc fermée.',
      es: 'Este trabajo fue cancelado, así que tu oferta está cerrada.',
      ht: 'Travay sa a anile, kidonk òf ou a fèmen.',
      ar: 'تم إلغاء هذه المهمة، لذا تم إغلاق عرضك.',
    },
  },
  payment_released: {
    title: {
      en: 'Payment released',
      fr: 'Paiement libéré',
      es: 'Pago liberado',
      ht: 'Peman an lage',
      ar: 'تم تحرير الدفع',
    },
    body: {
      en: 'Your payment has been released.',
      fr: 'Votre paiement a été libéré.',
      es: 'Tu pago ha sido liberado.',
      ht: 'Peman ou fin lage.',
      ar: 'تم تحرير دفعتك.',
    },
  },
  payment_receipt: {
    title: {
      en: 'Payment receipt',
      fr: 'Reçu de paiement',
      es: 'Recibo de pago',
      ht: 'Resi peman',
      ar: 'إيصال الدفع',
    },
    body: {
      en: 'Your job payment was completed successfully.',
      fr: 'Le paiement de votre mission a été effectué avec succès.',
      es: 'El pago de tu trabajo se completó correctamente.',
      ht: 'Peman travay ou a fèt avèk siksè.',
      ar: 'اكتمل دفع مهمتك بنجاح.',
    },
  },
  payout_requested: {
    title: {
      en: 'Payout requested',
      fr: 'Paiement demandé',
      es: 'Pago solicitado',
      ht: 'Peman mande',
      ar: 'تم طلب الدفع',
    },
    body: {
      en: 'Your payout request was received and is awaiting review.',
      fr: 'Votre demande de paiement a été reçue et est en cours d\u2019examen.',
      es: 'Tu solicitud de pago fue recibida y está en revisión.',
      ht: 'Yo resevwa demann peman ou an epi y ap egzamine li.',
      ar: 'تم استلام طلب الدفع الخاص بك وهو قيد المراجعة.',
    },
  },
  payout_approved: {
    title: {
      en: 'Payout approved',
      fr: 'Paiement approuvé',
      es: 'Pago aprobado',
      ht: 'Peman apwouve',
      ar: 'تمت الموافقة على الدفع',
    },
    body: {
      en: 'Your payout was approved and is on its way.',
      fr: 'Votre paiement a été approuvé et est en cours d\u2019envoi.',
      es: 'Tu pago fue aprobado y está en camino.',
      ht: 'Peman ou an apwouve epi li sou wout li.',
      ar: 'تمت الموافقة على دفعتك وهي في طريقها إليك.',
    },
  },
  // Group 9 partials Wave 2 Batch L (451, G9-A8): the driver hears when
  // ops approves their profile and when a payout is approved or paid.
  driver_approved: {
    title: {
      en: 'Driver profile approved',
      fr: 'Profil de chauffeur approuvé',
      es: 'Perfil de conductor aprobado',
      ht: 'Pwofil chofè apwouve',
      ar: 'تمت الموافقة على ملف السائق',
    },
    body: {
      en: 'Your driver profile was approved. You can now claim deliveries.',
      fr: 'Votre profil de chauffeur a été approuvé. Vous pouvez maintenant accepter des livraisons.',
      es: 'Tu perfil de conductor fue aprobado. Ya puedes reclamar entregas.',
      ht: 'Pwofil chofè ou an apwouve. Ou ka reklame livrezon kounye a.',
      ar: 'تمت الموافقة على ملف السائق الخاص بك. يمكنك الآن استلام التوصيلات.',
    },
  },
  // D-2061: a material capacity or insurance change returns an
  // approved driver profile to pending re-review; the driver hears
  // why claiming paused instead of discovering it at claim time.
  driver_approval_reset: {
    title: {
      en: 'Driver profile needs re-review',
      fr: 'Profil de chauffeur à réexaminer',
      es: 'El perfil de conductor necesita otra revisión',
      ht: 'Pwofil chofè a bezwen revizyon ankò',
      ar: 'يحتاج ملف السائق إلى إعادة مراجعة',
    },
    body: {
      en: 'You changed your capacity or insurance, so operations must re-review your profile before you can claim deliveries again.',
      fr: 'Vous avez modifié votre capacité ou votre assurance; les opérations doivent réexaminer votre profil avant que vous puissiez accepter des livraisons.',
      es: 'Cambiaste tu capacidad o tu seguro, así que operaciones debe revisar tu perfil antes de que puedas aceptar entregas otra vez.',
      ht: 'Ou chanje kapasite ou oswa asirans ou, kidonk operasyon dwe revize pwofil ou anvan ou ka reklame livrezon ankò.',
      ar: 'لقد غيرت قدرتك أو تأمينك، لذا يجب على العمليات إعادة مراجعة ملفك قبل أن تتمكن من استلام التوصيلات مرة أخرى.',
    },
  },
  // Group 9 audit fix 2026-12-10 (G9-N6): the driver hears when ops
  // decides a document. New types, not driver_document_renewal: that
  // title says the document is expiring soon, which would mislabel a
  // verified or rejected decision.
  driver_document_verified: {
    title: {
      en: 'Driver document verified',
      fr: 'Document de chauffeur vérifié',
      es: 'Documento de conductor verificado',
      ht: 'Dokiman chofè verifye',
      ar: 'تم التحقق من مستند السائق',
    },
    body: {
      en: 'Your document was verified. Check your documents for the details.',
      fr: 'Votre document a été vérifié. Consultez vos documents pour les détails.',
      es: 'Tu documento fue verificado. Revisa tus documentos para ver los detalles.',
      ht: 'Yo verifye dokiman ou an. Gade dokiman ou yo pou detay yo.',
      ar: 'تم التحقق من المستند الخاص بك. تحقق من مستنداتك للاطلاع على التفاصيل.',
    },
  },
  driver_document_rejected: {
    title: {
      en: 'Driver document rejected',
      fr: 'Document de chauffeur refusé',
      es: 'Documento de conductor rechazado',
      ht: 'Dokiman chofè rejte',
      ar: 'تم رفض مستند السائق',
    },
    body: {
      en: 'Your document was rejected. Check your documents, then upload a new one.',
      fr: 'Votre document a été refusé. Consultez vos documents, puis envoyez-en un nouveau.',
      es: 'Tu documento fue rechazado. Revisa tus documentos y sube uno nuevo.',
      ht: 'Yo rejte dokiman ou an. Gade dokiman ou yo, epi voye yon nouvo.',
      ar: 'تم رفض المستند الخاص بك. تحقق من مستنداتك، ثم ارفع مستندًا جديدًا.',
    },
  },
  driver_payout_approved: {
    title: {
      en: 'Driver payout approved',
      fr: 'Paiement chauffeur approuvé',
      es: 'Pago de conductor aprobado',
      ht: 'Peman chofè apwouve',
      ar: 'تمت الموافقة على دفعة السائق',
    },
    body: {
      en: 'Your delivery payout was approved and is on its way to being paid.',
      fr: 'Votre paiement de livraison a été approuvé et sera bientôt versé.',
      es: 'Tu pago de entrega fue aprobado y está en camino de pagarse.',
      ht: 'Peman livrezon ou an apwouve epi y ap peye li byento.',
      ar: 'تمت الموافقة على دفعة التوصيل الخاصة بك وهي في طريقها للدفع.',
    },
  },
  driver_payout_paid: {
    title: {
      en: 'Driver payout paid',
      fr: 'Paiement chauffeur versé',
      es: 'Pago de conductor realizado',
      ht: 'Peman chofè peye',
      ar: 'تم دفع دفعة السائق',
    },
    body: {
      en: 'Your delivery payout was paid. Check your payout history for the details.',
      fr: 'Votre paiement de livraison a été versé. Consultez votre historique de paiements pour les détails.',
      es: 'Tu pago de entrega fue realizado. Revisa tu historial de pagos para ver los detalles.',
      ht: 'Yo peye peman livrezon ou an. Gade istwa peman ou pou detay yo.',
      ar: 'تم دفع دفعة التوصيل الخاصة بك. تحقق من سجل الدفعات للاطلاع على التفاصيل.',
    },
  },
  // N16 remainder (G12 batch, D-651): the driver hears when a payout is voided.
  driver_payout_voided: {
    title: {
      en: 'Driver payout voided',
      fr: 'Paiement chauffeur annulé',
      es: 'Pago de conductor anulado',
      ht: 'Peman chofè anile',
      ar: 'تم إلغاء دفعة السائق',
    },
    body: {
      en: 'Your delivery payout was voided and will not be paid. Check your payout history for the details.',
      fr: 'Votre paiement de livraison a été annulé et ne sera pas versé. Consultez votre historique de paiements pour les détails.',
      es: 'Tu pago de entrega fue anulado y no se pagará. Revisa tu historial de pagos para ver los detalles.',
      ht: 'Yo anile peman livrezon ou an epi yo pap peye li. Gade istwa peman ou pou detay yo.',
      ar: 'تم إلغاء دفعة التوصيل الخاصة بك ولن يتم دفعها. تحقق من سجل الدفعات للاطلاع على التفاصيل.',
    },
  },
  // Group 9 partials Wave 2 Batch M (456, G9-A9): the periodic new-offer
  // digest. The body interpolates {count} from data.params in the
  // recipient's language.
  delivery_offer_digest: {
    title: {
      en: 'New delivery offers',
      fr: 'Nouvelles offres de livraison',
      es: 'Nuevas ofertas de entrega',
      ht: 'Nouvo òf livrezon',
      ar: 'عروض توصيل جديدة',
    },
    body: {
      en: '{count} new delivery offers are waiting in your service area. Open Driving to see them.',
      fr: '{count} nouvelles offres de livraison vous attendent dans votre zone de service. Ouvrez Conduite pour les voir.',
      es: '{count} nuevas ofertas de entrega te esperan en tu área de servicio. Abre Conducción para verlas.',
      ht: '{count} nouvo òf livrezon ap tann ou nan zòn sèvis ou an. Louvri Kondwi pou wè yo.',
      ar: 'هناك {count} من عروض التوصيل الجديدة بانتظارك في منطقة خدمتك. افتح قسم القيادة لعرضها.',
    },
  },
  payout_failed: {
    title: {
      en: 'Payout failed',
      fr: 'Paiement échoué',
      es: 'Pago fallido',
      ht: 'Peman an echwe',
      ar: 'فشل الدفع',
    },
    body: {
      en: 'Your payout could not be completed. Check the payout details for the reason.',
      fr: 'Votre paiement n’a pas pu être effectué. Consultez les détails du paiement pour en connaître la raison.',
      es: 'No se pudo completar tu pago. Revisa los detalles del pago para ver el motivo.',
      ht: 'Peman ou an pa t ka fini. Gade detay peman an pou rezon an.',
      ar: 'تعذّر إكمال دفعتك. تحقق من تفاصيل الدفع لمعرفة السبب.',
    },
  },
  payout_rejected: {
    title: {
      en: 'Payout rejected',
      fr: 'Paiement refusé',
      es: 'Pago rechazado',
      ht: 'Peman refize',
      ar: 'تم رفض الدفع',
    },
    body: {
      en: 'Your payout request was rejected. Check the review note for details.',
      fr: 'Votre demande de paiement a été refusée. Consultez la note d\u2019examen pour plus de détails.',
      es: 'Tu solicitud de pago fue rechazada. Revisa la nota de revisión para más detalles.',
      ht: 'Yo refize demann peman ou an. Gade nòt revizyon an pou plis detay.',
      ar: 'تم رفض طلب الدفع الخاص بك. تحقق من ملاحظة المراجعة لمزيد من التفاصيل.',
    },
  },
  // G7-13: these three payout notices arrived blank (tNotif returns empty
  // title/body for a missing entry, and the NULL title then fails the
  // notifications insert, so the owner heard nothing at all). The audit
  // misread payout_deposited's email button-text line as a title/body
  // entry; it had none either.
  payout_draft_created: {
    title: {
      en: 'Payout draft created',
      fr: 'Brouillon de paiement créé',
      es: 'Borrador de pago creado',
      ht: 'Bouyon peman kreye',
      ar: 'تم إنشاء مسودة دفع',
    },
    body: {
      en: 'A payout draft was created and is awaiting owner confirmation.',
      fr: 'Un brouillon de paiement a été créé et attend la confirmation du propriétaire.',
      es: 'Se creó un borrador de pago que está a la espera de la confirmación del propietario.',
      ht: 'Yo kreye yon bouyon peman k ap tann konfimasyon pwopriyetè a.',
      ar: 'تم إنشاء مسودة دفع وهي بانتظار تأكيد المالك.',
    },
  },
  payout_deposited: {
    title: {
      en: 'Payout deposited',
      fr: 'Paiement déposé',
      es: 'Pago depositado',
      ht: 'Peman depoze',
      ar: 'تم إيداع الدفع',
    },
    body: {
      en: 'Your payout was deposited to your connected account.',
      fr: 'Votre paiement a été déposé sur votre compte connecté.',
      es: 'Tu pago fue depositado en tu cuenta conectada.',
      ht: 'Peman ou an te depoze nan kont konekte ou an.',
      ar: 'تم إيداع دفعتك في حسابك المتصل.',
    },
  },
  // Group 17 slice 2 (D-1037; 859): a review case was transferred to the
  // recipient. {caseKind} is Access or Provisioning, {caseLabel} the
  // capability or provisioning kind, {actor} the transferring reviewer.
  review_case_assigned: {
    title: {
      en: 'Case assigned to you',
      fr: 'Dossier assigné',
      es: 'Caso asignado a ti',
      ht: 'Ka asiyen ba ou',
      ar: 'تم إسناد قضية إليك',
    },
    body: {
      en: '{caseKind} case {caseId} ({caseLabel}) was assigned to you by {actor}.',
      fr: 'Le dossier {caseKind} {caseId} ({caseLabel}) vous a été assigné par {actor}.',
      es: 'El caso {caseKind} {caseId} ({caseLabel}) te fue asignado por {actor}.',
      ht: 'Ka {caseKind} {caseId} ({caseLabel}) te asiyen ba ou pa {actor}.',
      ar: 'تم إسناد قضية {caseKind} {caseId} ({caseLabel}) إليك من قبل {actor}.',
    },
  },
  // G18-B4 (D-1954): profile-visibility appeal notices. {profileLabel} is
  // the hidden profile's display name; {note} the reviewer's decision note.
  profile_visibility_appeal_submitted: {
    title: {
      en: 'New profile visibility appeal',
      fr: 'Nouvel appel de visibilité de profil',
      es: 'Nueva apelación de visibilidad de perfil',
      ht: 'Nouvo apèl vizibilite pwofil',
      ar: 'طعن جديد في ظهور الملف الشخصي',
    },
    body: {
      en: 'The owner of {profileLabel} appealed its admin visibility hold. Open profile visibility to review it.',
      fr: "Le propriétaire de {profileLabel} a contesté sa restriction administrative de visibilité. Ouvrez la visibilité des profils pour l'examiner.",
      es: 'El propietario de {profileLabel} apeló su restricción administrativa de visibilidad. Abre la visibilidad de perfiles para revisarla.',
      ht: 'Pwopriyetè {profileLabel} te fè apèl kont restriksyon administratè sou vizibilite li. Louvri vizibilite pwofil pou revize li.',
      ar: 'طعن مالك {profileLabel} في قيد الظهور الإداري المفروض عليه. افتح ظهور الملفات الشخصية لمراجعته.',
    },
  },
  profile_visibility_appeal_approved: {
    title: {
      en: 'Your visibility appeal was approved',
      fr: 'Votre appel de visibilité a été approuvé',
      es: 'Tu apelación de visibilidad fue aprobada',
      ht: 'Apèl vizibilite ou a te apwouve',
      ar: 'تمت الموافقة على طعن الظهور الخاص بك',
    },
    body: {
      en: 'The admin visibility hold on your profile was removed. It will appear publicly when your listing is enabled.',
      fr: 'La restriction administrative de visibilité de votre profil a été supprimée. Il apparaîtra publiquement lorsque votre annonce sera activée.',
      es: 'Se eliminó la restricción administrativa de visibilidad de tu perfil. Aparecerá públicamente cuando actives tu anuncio.',
      ht: 'Yo retire restriksyon administratè sou vizibilite pwofil ou a. Li ap parèt piblikman lè lis ou a aktive.',
      ar: 'تمت إزالة قيد الظهور الإداري عن ملفك الشخصي. سيظهر للعامة عند تفعيل إدراجك.',
    },
  },
  profile_visibility_appeal_denied: {
    title: {
      en: 'Your visibility appeal was denied',
      fr: 'Votre appel de visibilité a été refusé',
      es: 'Tu apelación de visibilidad fue denegada',
      ht: 'Apèl vizibilite ou a te refize',
      ar: 'تم رفض طعن الظهور الخاص بك',
    },
    body: {
      en: 'The admin visibility hold on your profile remains in effect. Reviewer note: {note} Contact support if you believe this was made in error.',
      fr: "La restriction administrative de visibilité de votre profil reste en vigueur. Note de l'examinateur : {note} Contactez l'assistance si vous pensez qu'il s'agit d'une erreur.",
      es: 'La restricción administrativa de visibilidad de tu perfil sigue vigente. Nota del revisor: {note} Contacta con soporte si crees que fue un error.',
      ht: 'Restriksyon administratè sou vizibilite pwofil ou a rete an vigè. Nòt revizè a: {note} Kontakte sipò si ou panse se te yon erè.',
      ar: 'يبقى قيد الظهور الإداري على ملفك الشخصي ساريًا. ملاحظة المراجع: {note} اتصل بالدعم إذا كنت تعتقد أن هذا حدث عن طريق الخطأ.',
    },
  },
  // Group 19 second half, G19-A9 (D-1396): provisioning lifecycle
  // notices. {caseId} is the request id, {caseLabel} the provisioning
  // kind, {team} the owning team.
  // G17-A2: the provisioning decide notice. {caseLabel} is the kind;
  // {reason} on a decline is the reviewer's decision note (D-1050).
  provisioning_approved: {
    title: {
      en: 'Your provisioning request was approved',
      fr: 'Votre demande d’approvisionnement a été approuvée',
      es: 'Tu solicitud de aprovisionamiento fue aprobada',
      ht: 'Demann apwovizyònman ou an te apwouve',
      ar: 'تمت الموافقة على طلب التوفير الخاص بك',
    },
    body: {
      en: 'Your {caseLabel} provisioning request was approved. It will be handed off to the owning team next, and you will be told when your credential is issued.',
      fr: 'Votre demande d’approvisionnement {caseLabel} a été approuvée. Elle sera ensuite transmise à l’équipe responsable, et vous serez informé lorsque votre justificatif sera émis.',
      es: 'Tu solicitud de aprovisionamiento {caseLabel} fue aprobada. A continuación se entregará al equipo responsable y se te avisará cuando se emita tu credencial.',
      ht: 'Demann apwovizyònman {caseLabel} ou an te apwouve. Apre sa y ap remèt li bay ekip ki responsab la, epi y ap di w lè kalifikasyon ou an emèt.',
      ar: 'تمت الموافقة على طلب التوفير {caseLabel} الخاص بك. وسيتم تسليمه بعد ذلك إلى الفريق المسؤول، وسيتم إعلامك عند إصدار بيانات الاعتماد الخاصة بك.',
    },
  },
  provisioning_declined: {
    title: {
      en: 'Your provisioning request was declined',
      fr: 'Votre demande d’approvisionnement a été refusée',
      es: 'Tu solicitud de aprovisionamiento fue rechazada',
      ht: 'Demann apwovizyònman ou an te refize',
      ar: 'تم رفض طلب التوفير الخاص بك',
    },
    body: {
      en: 'Your {caseLabel} provisioning request was declined. Reason: {reason} You can review the decision on your access page and contact support if you believe it was made in error.',
      fr: 'Votre demande d’approvisionnement {caseLabel} a été refusée. Motif : {reason} Vous pouvez consulter la décision sur votre page d’accès et contacter l’assistance si vous pensez qu’il s’agit d’une erreur.',
      es: 'Tu solicitud de aprovisionamiento {caseLabel} fue rechazada. Motivo: {reason} Puedes revisar la decisión en tu página de acceso y contactar con soporte si crees que fue un error.',
      ht: 'Demann apwovizyònman {caseLabel} ou an te refize. Rezon: {reason} Ou ka revize desizyon an sou paj aksè ou an epi kontakte sipò si w panse se te yon erè.',
      ar: 'تم رفض طلب التوفير {caseLabel} الخاص بك. السبب: {reason} يمكنك مراجعة القرار في صفحة الوصول الخاصة بك والاتصال بالدعم إذا كنت تعتقد أنه صدر عن طريق الخطأ.',
    },
  },
  provisioning_handed_off: {
    title: {
      en: 'Your provisioning request was handed off',
      fr: 'Votre demande d’approvisionnement a été transmise',
      es: 'Tu solicitud de aprovisionamiento fue entregada',
      ht: 'Demann apwovizyònman ou an te remèt',
      ar: 'تم تسليم طلب التوفير الخاص بك',
    },
    body: {
      en: 'Your {caseLabel} provisioning request was handed off to the {team} team.',
      fr: 'Votre demande d’approvisionnement {caseLabel} a été transmise à l’équipe {team}.',
      es: 'Tu solicitud de aprovisionamiento {caseLabel} fue entregada al equipo {team}.',
      ht: 'Demann apwovizyònman {caseLabel} ou an te remèt bay ekip {team} la.',
      ar: 'تم تسليم طلب التوفير {caseLabel} الخاص بك إلى فريق {team}.',
    },
  },
  provisioning_team_handoff: {
    title: {
      en: 'Provisioning case handed off',
      fr: 'Dossier d’approvisionnement transmis',
      es: 'Caso de aprovisionamiento entregado',
      ht: 'Ka apwovizyònman remèt',
      ar: 'تم تسليم قضية التوفير',
    },
    body: {
      en: 'A {caseLabel} provisioning request was handed off to the {team} team.',
      fr: 'Une demande d’approvisionnement {caseLabel} a été transmise à l’équipe {team}.',
      es: 'Una solicitud de aprovisionamiento {caseLabel} fue entregada al equipo {team}.',
      ht: 'Yon demann apwovizyònman {caseLabel} te remèt bay ekip {team} la.',
      ar: 'تم تسليم طلب توفير {caseLabel} إلى فريق {team}.',
    },
  },
  provisioning_issued: {
    title: {
      en: 'Your credential was issued',
      fr: 'Votre justificatif a été émis',
      es: 'Tu credencial fue emitida',
      ht: 'Kalifikasyon ou an te emèt',
      ar: 'تم إصدار بيانات الاعتماد الخاصة بك',
    },
    body: {
      en: 'Your {caseLabel} credential was issued. Please acknowledge receipt and confirm it works.',
      fr: 'Votre justificatif {caseLabel} a été émis. Veuillez accuser réception et confirmer qu’il fonctionne.',
      es: 'Tu credencial {caseLabel} fue emitida. Confirma la recepción y que funciona.',
      ht: 'Kalifikasyon {caseLabel} ou an te emèt. Tanpri konfime resi a epi konfime li fonksyone.',
      ar: 'تم إصدار بيانات اعتماد {caseLabel} الخاصة بك. يُرجى الإقرار بالاستلام وتأكيد أنها تعمل.',
    },
  },
  provisioning_issuance_failed: {
    title: {
      en: 'Your credential could not be issued',
      fr: 'Votre justificatif n’a pas pu être émis',
      es: 'No se pudo emitir tu credencial',
      ht: 'Kalifikasyon ou an pa t ka emèt',
      ar: 'تعذّر إصدار بيانات الاعتماد الخاصة بك',
    },
    body: {
      en: 'Issuance of your {caseLabel} credential failed. The owning team will follow up.',
      fr: 'L’émission de votre justificatif {caseLabel} a échoué. L’équipe responsable assurera le suivi.',
      es: 'La emisión de tu credencial {caseLabel} falló. El equipo responsable hará seguimiento.',
      ht: 'Emisyon kalifikasyon {caseLabel} ou an echwe. Ekip ki responsab la ap fè swivi.',
      ar: 'فشل إصدار بيانات اعتماد {caseLabel} الخاصة بك. وسيتابع الفريق المسؤول الأمر.',
    },
  },
  provisioning_owner_ready: {
    title: {
      en: 'Provisioning case ready for final acknowledgment',
      fr: 'Dossier d’approvisionnement prêt pour la confirmation finale',
      es: 'Caso de aprovisionamiento listo para la confirmación final',
      ht: 'Ka apwovizyònman pare pou konfimasyon final la',
      ar: 'قضية التوفير جاهزة للتأكيد النهائي',
    },
    body: {
      en: 'The applicant acknowledged receipt and activation was verified for the {caseLabel} provisioning request. It is ready for final acknowledgment.',
      fr: 'Le demandeur a accusé réception et l’activation a été vérifiée pour la demande d’approvisionnement {caseLabel}. Elle est prête pour la confirmation finale.',
      es: 'El solicitante confirmó la recepción y se verificó la activación de la solicitud de aprovisionamiento {caseLabel}. Está lista para la confirmación final.',
      ht: 'Aplikan an konfime resi a epi aktivasyon an te verifye pou demann apwovizyònman {caseLabel} la. Li pare pou konfimasyon final la.',
      ar: 'أقرّ مقدم الطلب بالاستلام وتم التحقق من التفعيل لطلب التوفير {caseLabel}. وهو جاهز للتأكيد النهائي.',
    },
  },
  provisioning_complete: {
    title: {
      en: 'Your provisioning is complete',
      fr: 'Votre approvisionnement est terminé',
      es: 'Tu aprovisionamiento está completo',
      ht: 'Apwovizyònman ou an fini',
      ar: 'اكتمل التوفير الخاص بك',
    },
    body: {
      en: 'Your {caseLabel} provisioning request is complete.',
      fr: 'Votre demande d’approvisionnement {caseLabel} est terminée.',
      es: 'Tu solicitud de aprovisionamiento {caseLabel} está completa.',
      ht: 'Demann apwovizyònman {caseLabel} ou an fini.',
      ar: 'اكتمل طلب التوفير {caseLabel} الخاص بك.',
    },
  },
  // Group 17 slice 4 (D-1048; 870): an applicant resubmitted on a case
  // owned by the recipient. {caseLabel} is the capability, {actor} the
  // applicant's email.
  review_case_response: {
    title: {
      en: 'Applicant responded to your case',
      fr: 'Le candidat a répondu à votre dossier',
      es: 'El solicitante respondió a tu caso',
      ht: 'Aplikan an te reponn ka ou a',
      ar: 'ردّ مقدّم الطلب على قضيتك',
    },
    body: {
      en: 'Access case {caseId} ({caseLabel}) has a new response from {actor}.',
      fr: 'Le dossier d’accès {caseId} ({caseLabel}) a une nouvelle réponse de {actor}.',
      es: 'El caso de acceso {caseId} ({caseLabel}) tiene una nueva respuesta de {actor}.',
      ht: 'Ka aksè {caseId} ({caseLabel}) gen yon nouvo repons nan men {actor}.',
      ar: 'تحتوي قضية الوصول {caseId} ({caseLabel}) على رد جديد من {actor}.',
    },
  },
  payout_reversed: {
    title: {
      en: 'Payout reversed',
      fr: 'Paiement annulé',
      es: 'Pago revertido',
      ht: 'Peman an anile',
      ar: 'تم عكس الدفع',
    },
    body: {
      en: 'Your payout was reversed by the payment provider. The amount is being returned to your restaurant balance.',
      fr: 'Votre paiement a été annulé par le prestataire de paiement. Le montant est en cours de retour sur le solde de votre restaurant.',
      es: 'Tu pago fue revertido por el proveedor de pagos. El importe se está devolviendo al saldo de tu restaurante.',
      ht: 'Prestataire peman an te anile peman ou an. Yo ap remèt lajan an nan balans restoran ou an.',
      ar: 'تم عكس دفعتك من قبل مزود الدفع. ويجري إرجاع المبلغ إلى رصيد مطعمك.',
    },
  },
  refund: {
    title: {
      en: 'Refund processed', fr: 'Remboursement traité', es: 'Reembolso procesado',
      ht: 'Ranbousman trete', ar: 'تمت معالجة الاسترداد',
    },
    body: {
      en: 'Your payment refund has been processed.',
      fr: 'Le remboursement de votre paiement a été traité.',
      es: 'Se procesó el reembolso de tu pago.',
      ht: 'Ranbousman peman ou a trete.',
      ar: 'تمت معالجة استرداد دفعتك.',
    },
  },
  refund_failed: {
    title: {
      en: 'Refund needs attention', fr: 'Remboursement à vérifier', es: 'Reembolso requiere atención',
      ht: 'Ranbousman bezwen atansyon', ar: 'يحتاج الاسترداد إلى مراجعة',
    },
    body: {
      en: 'Your payment refund could not be completed automatically. Please review the job or contact support.',
      fr: 'Votre remboursement n’a pas pu être effectué automatiquement. Consultez la mission ou contactez le support.',
      es: 'No se pudo completar automáticamente el reembolso. Revisa el trabajo o contacta con soporte.',
      ht: 'Ranbousman peman ou pa t ka fini otomatikman. Revize travay la oswa kontakte sipò.',
      ar: 'تعذر إكمال استرداد دفعتك تلقائيًا. راجع المهمة أو اتصل بالدعم.',
    },
  },
  oxsteed_credit_transaction: {
    title: {
      en: 'OxSteed Credit activity',
      fr: 'Activité OxSteed Credit',
      es: 'Actividad de OxSteed Credit',
      ht: 'Aktivite OxSteed Credit',
      ar: 'نشاط OxSteed Credit',
    },
    body: {
      en: 'Review your OxSteed Credit activity.',
      fr: 'Consultez votre activité OxSteed Credit.',
      es: 'Revisa tu actividad de OxSteed Credit.',
      ht: 'Revize aktivite OxSteed Credit ou.',
      ar: 'راجع نشاط OxSteed Credit الخاص بك.',
    },
  },
  // N15 (D-744): Invest money-event notices. The caller body appends
  // after these template bodies (amounts, deadlines), so the templates
  // stay generic with no placeholders.
  invest_distribution_paid: {
    title: {
      en: 'Distribution paid',
      fr: 'Distribution versée',
      es: 'Distribución pagada',
      ht: 'Distribisyon peye',
      ar: 'تم دفع التوزيعات',
    },
    body: {
      en: 'A distribution was credited to your OxSteed Credit balance.',
      fr: 'Une distribution a été créditée sur votre solde OxSteed Credit.',
      es: 'Se acreditó una distribución a tu saldo de OxSteed Credit.',
      ht: 'Yo kredite yon distribisyon nan balans OxSteed Credit ou.',
      ar: 'تمت إضافة توزيعات إلى رصيد OxSteed Credit الخاص بك.',
    },
  },
  invest_proceeds_released: {
    title: {
      en: 'Proceeds released',
      fr: 'Fonds libérés',
      es: 'Fondos liberados',
      ht: 'Lajan yo libere',
      ar: 'تم تحرير العائدات',
    },
    body: {
      en: 'The proceeds for your opportunity were released.',
      fr: 'Les fonds de votre opportunité ont été libérés.',
      es: 'Se liberaron los fondos de tu oportunidad.',
      ht: 'Yo libere lajan opòtinite ou.',
      ar: 'تم تحرير عائدات فرصتك.',
    },
  },
  invest_raise_closed: {
    title: {
      en: 'Raise closed',
      fr: 'Levée clôturée',
      es: 'Ronda cerrada',
      ht: 'Leve a fèmen',
      ar: 'تم إغلاق الجولة',
    },
    body: {
      en: 'Your investment closed. Your Credit was debited and your position was created.',
      fr: 'Votre investissement est clôturé. Votre Crédit a été débité et votre position créée.',
      es: 'Tu inversión se cerró. Se debitó tu Crédito y se creó tu posición.',
      ht: 'Envestisman ou fèmen. Yo debite Kredi ou epi yo kreye pozisyon ou.',
      ar: 'تم إغلاق استثمارك. تم خصم رصيدك وإنشاء مركزك.',
    },
  },
  invest_commitment_excluded: {
    title: {
      en: 'Commitment excluded from closing',
      fr: 'Engagement exclu de la clôture',
      es: 'Compromiso excluido del cierre',
      ht: 'Angajman eskli nan fèmti a',
      ar: 'تم استبعاد الالتزام من الإغلاق',
    },
    body: {
      en: 'Your commitment was excluded from the closing because it was not reconfirmed against the current agreement version. It stays reserved.',
      fr: 'Votre engagement a été exclu de la clôture car il n’a pas été reconfirmé sur la version actuelle de l’accord. Il reste réservé.',
      es: 'Tu compromiso quedó excluido del cierre porque no lo reconfirmaste con la versión vigente del acuerdo. Sigue reservado.',
      ht: 'Yo eskli angajman ou nan fèmti a paske ou pa t rekonfime l sou vèsyon aktyèl akò a. Li rete rezève.',
      ar: 'تم استبعاد التزامك من الإغلاق لأنه لم تتم إعادة تأكيده وفق النسخة الحالية من الاتفاقية. ويبقى محجوزًا.',
    },
  },
  invest_amendment_reconfirmation_requested: {
    title: {
      en: 'Reconfirmation requested',
      fr: 'Reconfirmation demandée',
      es: 'Reconfirmación solicitada',
      ht: 'Yo mande rekonfimasyon',
      ar: 'تم طلب إعادة التأكيد',
    },
    body: {
      en: 'An amendment was proposed for an opportunity you invested in. Review it and reconfirm before the deadline.',
      fr: 'Une modification a été proposée pour une opportunité dans laquelle vous avez investi. Relisez-la et reconfirmez avant la date limite.',
      es: 'Se propuso una modificación para una oportunidad en la que invertiste. Revísala y reconfírmala antes de la fecha límite.',
      ht: 'Yo pwopoze yon modifikasyon pou yon opòtinite ou te envesti ladan l. Revize l epi rekonfime anvan dat limit la.',
      ar: 'تم اقتراح تعديل على فرصة استثمرت فيها. راجعه وأعد تأكيده قبل الموعد النهائي.',
    },
  },
  invest_reporting_audience_granted: {
    title: {
      en: 'Investor reporting access granted',
      fr: 'Accès aux rapports investisseurs accordé',
      es: 'Acceso a informes para inversores concedido',
      ht: 'Aksè rapò envestisè yo bay',
      ar: 'تم منح الوصول إلى تقارير المستثمرين',
    },
    body: {
      en: 'You can now view the reporting datasets in your audience. Open the investor dashboard to see what you can access.',
      fr: 'Vous pouvez désormais consulter les jeux de données de votre audience. Ouvrez le tableau de bord investisseur pour voir ce à quoi vous avez accès.',
      es: 'Ya puede consultar los conjuntos de datos de su audiencia. Abra el panel del inversor para ver a qué tiene acceso.',
      ht: 'Kounye a ou ka wè dataset odyans ou yo. Louvri tablodbò envestisè a pou wè sa ou ka jwenn aksè.',
      ar: 'يمكنك الآن عرض مجموعات البيانات في جمهورك. افتح لوحة معلومات المستثمر لترى ما يمكنك الوصول إليه.',
    },
  },
  invest_reporting_audience_changed: {
    title: {
      en: 'Investor reporting access changed',
      fr: 'Accès aux rapports investisseurs modifié',
      es: 'Acceso a informes para inversores modificado',
      ht: 'Aksè rapò envestisè yo chanje',
      ar: 'تم تغيير الوصول إلى تقارير المستثمرين',
    },
    body: {
      en: 'Your investor reporting access changed. Open the investor dashboard to see your current datasets and entities.',
      fr: 'Votre accès aux rapports investisseurs a changé. Ouvrez le tableau de bord investisseur pour voir vos jeux de données et entités actuels.',
      es: 'Su acceso a informes para inversores cambió. Abra el panel del inversor para ver sus conjuntos de datos y entidades actuales.',
      ht: 'Aksè rapò envestisè ou chanje. Louvri tablodbò envestisè a pou wè dataset ak antite ou yo kounye a.',
      ar: 'تم تغيير وصولك إلى تقارير المستثمرين. افتح لوحة معلومات المستثمر لترى مجموعات البيانات والكيانات الحالية.',
    },
  },
  // 737 (D-780): removal is its own type, not a "changed" — the holder
  // can no longer open the dashboard, so the notice points at Settings
  // to re-apply instead of at a page that would 403.
  invest_reporting_audience_removed: {
    title: {
      en: 'Investor reporting access removed',
      fr: 'Accès aux rapports investisseurs retiré',
      es: 'Acceso a informes para inversores retirado',
      ht: 'Aksè rapò envestisè yo retire',
      ar: 'تمت إزالة الوصول إلى تقارير المستثمرين',
    },
    body: {
      en: 'Your investor reporting access was removed. Your reporting datasets and entities are no longer available. You can request access again from Settings.',
      fr: 'Votre accès aux rapports investisseurs a été retiré. Vos jeux de données et entités ne sont plus disponibles. Vous pouvez demander à nouveau l’accès depuis Réglages.',
      es: 'Se retiró su acceso a informes para inversores. Sus conjuntos de datos y entidades ya no están disponibles. Puede volver a solicitar acceso desde Ajustes.',
      ht: 'Yo retire aksè rapò envestisè ou. Dataset ak antite ou yo pa disponib ankò. Ou ka mande aksè ankò nan Anviwònman.',
      ar: 'تمت إزالة وصولك إلى تقارير المستثمرين. لم تعد مجموعات البيانات والكيانات الخاصة بك متاحة. يمكنك طلب الوصول مجددًا من الإعدادات.',
    },
  },
  // G14-B2 (D-849): suspension is its own type for the same reason —
  // the suspended holder fails the gate, so the notice names the
  // suspension and points at Settings, never at the dashboard.
  invest_reporting_audience_suspended: {
    title: {
      en: 'Investor reporting access suspended',
      fr: 'Accès aux rapports investisseurs suspendu',
      es: 'Acceso a informes para inversores suspendido',
      ht: 'Aksè rapò envestisè yo sispann',
      ar: 'تم تعليق الوصول إلى تقارير المستثمرين',
    },
    body: {
      en: 'Your investor reporting access was suspended. Your reporting datasets and entities are unavailable while the suspension stands. You can review your applications in Settings.',
      fr: 'Votre accès aux rapports investisseurs a été suspendu. Vos jeux de données et entités sont indisponibles pendant la suspension. Vous pouvez consulter vos demandes dans Réglages.',
      es: 'Su acceso a informes para inversores fue suspendido. Sus conjuntos de datos y entidades no están disponibles mientras dure la suspensión. Puede revisar sus solicitudes en Ajustes.',
      ht: 'Yo sispann aksè rapò envestisè ou. Dataset ak antite ou yo pa disponib pandan sispansyon an. Ou ka revize demann ou yo nan Anviwònman.',
      ar: 'تم تعليق وصولك إلى تقارير المستثمرين. مجموعات البيانات والكيانات الخاصة بك غير متاحة أثناء التعليق. يمكنك مراجعة طلباتك في الإعدادات.',
    },
  },
  credit_identity_verification_requested: {
    title: { en: 'Identity review requested', es: 'Solicitud de revisión de identidad', fr: 'Demande de vérification d’identité', ht: 'Demann verifikasyon idantite', ar: 'تم طلب مراجعة الهوية' },
    body: { en: 'Your identity review request is in the compliance queue.', es: 'Tu solicitud de revisión de identidad está en la cola de cumplimiento.', fr: 'Votre demande de vérification d’identité est dans la file de conformité.', ht: 'Demann verifikasyon idantite ou nan ke konformite a.', ar: 'طلب مراجعة هويتك في قائمة الامتثال.' },
  },
  credit_identity_verification_approved: {
    title: { en: 'Identity verification approved', es: 'Verificación de identidad aprobada', fr: 'Vérification d’identité approuvée', ht: 'Verifikasyon idantite apwouve', ar: 'تمت الموافقة على التحقق من الهوية' },
    body: { en: 'Your identity verification was approved.', es: 'Tu verificación de identidad fue aprobada.', fr: 'Votre vérification d’identité a été approuvée.', ht: 'Yo apwouve verifikasyon idantite ou.', ar: 'تمت الموافقة على التحقق من هويتك.' },
  },
  credit_identity_verification_rejected: {
    title: { en: 'Identity verification needs attention', es: 'La verificación de identidad requiere atención', fr: 'La vérification d’identité nécessite votre attention', ht: 'Verifikasyon idantite bezwen atansyon', ar: 'يحتاج التحقق من الهوية إلى مراجعة' },
    body: { en: 'Your identity verification was not approved. Review the reason and submit a new request.', es: 'Tu verificación de identidad no fue aprobada. Revisa el motivo y envía una nueva solicitud.', fr: 'Votre vérification d’identité n’a pas été approuvée. Consultez le motif et envoyez une nouvelle demande.', ht: 'Yo pa apwouve verifikasyon idantite ou. Revize rezon an epi voye yon nouvo demann.', ar: 'لم تتم الموافقة على التحقق من هويتك. راجع السبب وأرسل طلبًا جديدًا.' },
  },
  credit_identity_verification_appeal_submitted: {
    title: { en: 'Identity appeal submitted', es: 'Apelación de identidad enviada', fr: 'Appel d’identité envoyé', ht: 'Apèl idantite soumèt', ar: 'تم إرسال استئناف الهوية' },
    body: { en: 'Your appeal was submitted for compliance review.', es: 'Tu apelación fue enviada para revisión de cumplimiento.', fr: 'Votre appel a été envoyé pour vérification de conformité.', ht: 'Yo soumèt apèl ou pou revizyon konformite.', ar: 'تم إرسال استئنافك لمراجعة الامتثال.' },
  },
  credit_identity_verification_appeal_approved: {
    title: { en: 'Identity appeal accepted', es: 'Apelación de identidad aceptada', fr: 'Appel d’identité accepté', ht: 'Yo aksepte apèl idantite a', ar: 'تم قبول استئناف الهوية' },
    body: { en: 'Your appeal was accepted and your identity review is back in the compliance queue.', es: 'Tu apelación fue aceptada y tu revisión de identidad volvió a la cola de cumplimiento.', fr: 'Votre appel a été accepté et votre vérification est de nouveau dans la file de conformité.', ht: 'Yo aksepte apèl ou epi yo mete revizyon idantite a nan ke konformite a ankò.', ar: 'تم قبول استئنافك وأعيدت مراجعة هويتك إلى قائمة الامتثال.' },
  },
  credit_identity_verification_appeal_rejected: {
    title: { en: 'Identity appeal not approved', es: 'Apelación de identidad no aprobada', fr: 'Appel d’identité non approuvé', ht: 'Yo pa apwouve apèl idantite a', ar: 'لم تتم الموافقة على استئناف الهوية' },
    body: { en: 'Your identity verification appeal was not approved.', es: 'Tu apelación de verificación de identidad no fue aprobada.', fr: 'Votre appel de vérification d’identité n’a pas été approuvé.', ht: 'Yo pa apwouve apèl verifikasyon idantite ou a.', ar: 'لم تتم الموافقة على استئناف التحقق من هويتك.' },
  },
  credit_identity_verification_expired: {
    title: { en: 'Identity verification expired', es: 'Verificación de identidad vencida', fr: 'Vérification d’identité expirée', ht: 'Verifikasyon idantite ekspire', ar: 'انتهت صلاحية التحقق من الهوية' },
    body: { en: 'Your identity verification has expired. Submit a new request to restore your verification tier.', es: 'Tu verificación de identidad ha vencido. Envía una nueva solicitud para recuperar tu nivel de verificación.', fr: 'Votre vérification d’identité a expiré. Envoyez une nouvelle demande pour restaurer votre niveau de vérification.', ht: 'Verifikasyon idantite ou ekspire. Voye yon nouvo demann pou repran nivo verifikasyon ou.', ar: 'انتهت صلاحية التحقق من هويتك. أرسل طلبًا جديدًا لاستعادة مستوى التحقق الخاص بك.' },
  },
  credit_identity_verification_expiring: {
    title: { en: 'Identity verification expiring soon', es: 'La verificación de identidad vence pronto', fr: 'Vérification d’identité bientôt expirée', ht: 'Verifikasyon idantite prèt pou ekspire', ar: 'سينتهي التحقق من الهوية قريبًا' },
    body: { en: 'Your identity verification expires soon. Submit a new request now to avoid losing your verification tier.', es: 'Tu verificación de identidad vence pronto. Envía una nueva solicitud ahora para no perder tu nivel de verificación.', fr: 'Votre vérification d’identité expire bientôt. Envoyez une nouvelle demande maintenant pour ne pas perdre votre niveau de vérification.', ht: 'Verifikasyon idantite ou prèt pou ekspire. Voye yon nouvo demann kounye a pou pa pèdi nivo verifikasyon ou.', ar: 'سينتهي التحقق من هويتك قريبًا. أرسل طلبًا جديدًا الآن لتجنب فقدان مستوى التحقق الخاص بك.' },
  },
  credit_sanctions_review_required: {
    title: { en: 'Compliance review required', es: 'Se requiere una revisión de cumplimiento', fr: 'Vérification de conformité requise', ht: 'Revizyon konformite obligatwa', ar: 'مراجعة الامتثال مطلوبة' },
    body: { en: 'Credit activity is paused while a compliance review is completed.', es: 'La actividad de crédito está pausada mientras se completa una revisión de cumplimiento.', fr: 'L’activité de crédit est suspendue pendant la vérification de conformité.', ht: 'Aktivite kredi a kanpe pandan revizyon konformite a ap fèt.', ar: 'تم إيقاف نشاط الائتمان حتى اكتمال مراجعة الامتثال.' },
  },
  credit_sanctions_cleared: {
    title: { en: 'Compliance review cleared', es: 'Revisión de cumplimiento aprobada', fr: 'Vérification de conformité levée', ht: 'Revizyon konformite otorize', ar: 'تمت الموافقة على مراجعة الامتثال' },
    body: { en: 'Your compliance review was cleared. Credit activity may resume if other requirements are met.', es: 'Tu revisión de cumplimiento fue aprobada. La actividad de crédito puede reanudarse si se cumplen los demás requisitos.', fr: 'Votre vérification de conformité a été levée. L’activité de crédit peut reprendre si les autres conditions sont remplies.', ht: 'Yo otorize revizyon konformite ou. Aktivite kredi ka rekòmanse si lòt kondisyon yo ranpli.', ar: 'تمت الموافقة على مراجعة الامتثال. يمكن استئناف نشاط الائتمان إذا استوفيت المتطلبات الأخرى.' },
  },
  credit_sanctions_confirmed: {
    title: { en: 'Compliance review remains open', es: 'La revisión de cumplimiento sigue abierta', fr: 'La vérification de conformité reste ouverte', ht: 'Revizyon konformite a toujou ouvè', ar: 'لا تزال مراجعة الامتثال مفتوحة' },
    body: { en: 'Your compliance review remains open while the case is investigated.', es: 'Tu revisión de cumplimiento sigue abierta mientras se investiga el caso.', fr: 'Votre vérification de conformité reste ouverte pendant l’enquête.', ht: 'Revizyon konformite ou toujou ouvè pandan y ap envestige ka a.', ar: 'لا تزال مراجعة الامتثال مفتوحة أثناء التحقيق في الحالة.' },
  },
  // OxSteed Credit cashback (Bonus Credit). Amounts arrive preformatted
  // in the recipient currency via data.params; spend-only wording is
  // deliberate so nobody reads bonus as cashable balance.
  credit_bonus_earned: {
    title: { en: 'You earned Bonus Credit', es: 'Ganaste Crédito Bonus', fr: 'Vous avez gagné du Crédit Bonus', ht: 'Ou genyen Kredi Bonus', ar: 'لقد ربحت رصيدًا إضافيًا' },
    body: {
      en: 'You earned {amount} in Bonus Credit. It becomes spendable when it vests and can be used on OxSteed purchases.',
      es: 'Ganaste {amount} en Crédito Bonus. Podrás gastarlo cuando se consolide, en compras dentro de OxSteed.',
      fr: 'Vous avez gagné {amount} en Crédit Bonus. Il devient utilisable une fois acquis, pour vos achats sur OxSteed.',
      ht: 'Ou genyen {amount} nan Kredi Bonus. Ou ap ka depanse l lè li vin disponib, nan acha sou OxSteed.',
      ar: 'لقد ربحت {amount} من الرصيد الإضافي. يصبح قابلًا للإنفاق عند استحقاقه ويمكن استخدامه في مشتريات OxSteed.',
    },
  },
  credit_bonus_vested: {
    title: { en: 'Bonus Credit is ready to spend', es: 'Tu Crédito Bonus ya se puede gastar', fr: 'Votre Crédit Bonus est prêt à utiliser', ht: 'Kredi Bonus ou pare pou depanse', ar: 'الرصيد الإضافي جاهز للإنفاق' },
    body: {
      en: '{amount} in Bonus Credit is now spendable on OxSteed purchases. Bonus Credit is applied before your cashable balance.',
      es: '{amount} en Crédito Bonus ya se puede gastar en compras dentro de OxSteed. El Crédito Bonus se aplica antes que tu saldo retirable.',
      fr: '{amount} en Crédit Bonus est maintenant utilisable pour vos achats sur OxSteed. Le Crédit Bonus est appliqué avant votre solde retirable.',
      ht: '{amount} nan Kredi Bonus disponib kounye a pou acha sou OxSteed. Yo aplike Kredi Bonus anvan balans ou ka retire a.',
      ar: 'أصبح {amount} من الرصيد الإضافي قابلًا للإنفاق الآن في مشتريات OxSteed. يتم تطبيق الرصيد الإضافي قبل رصيدك القابل للسحب.',
    },
  },
  credit_bonus_expiring: {
    title: { en: 'Bonus Credit expiring soon', es: 'Tu Crédito Bonus vence pronto', fr: 'Votre Crédit Bonus expire bientôt', ht: 'Kredi Bonus ou prèt pou ekspire', ar: 'الرصيد الإضافي سينتهي قريبًا' },
    body: {
      en: 'You have {amount} in Bonus Credit expiring in {days} days. Use it on an OxSteed purchase or earn or spend Bonus Credit to keep it active.',
      es: 'Tienes {amount} en Crédito Bonus que vence en {days} días. Úsalo en una compra en OxSteed, o gana o gasta Crédito Bonus para mantenerlo activo.',
      fr: 'Vous avez {amount} en Crédit Bonus qui expire dans {days} jours. Utilisez-le pour un achat sur OxSteed, ou gagnez ou dépensez du Crédit Bonus pour le garder actif.',
      ht: 'Ou gen {amount} nan Kredi Bonus k ap ekspire nan {days} jou. Itilize l nan yon acha sou OxSteed, oswa genyen oswa depanse Kredi Bonus pou kenbe l aktif.',
      ar: 'لديك {amount} من الرصيد الإضافي سينتهي خلال {days} يومًا. استخدمه في عملية شراء على OxSteed أو اربح أو أنفق رصيدًا إضافيًا لإبقائه نشطًا.',
    },
  },
  credit_bonus_clawed: {
    title: { en: 'Bonus Credit adjusted', es: 'Crédito Bonus ajustado', fr: 'Crédit Bonus ajusté', ht: 'Kredi Bonus ajiste', ar: 'تم تعديل الرصيد الإضافي' },
    body: {
      en: '{amount} in Bonus Credit was removed because the purchase it came from was refunded or reversed. Open your OxSteed Credit wallet to see the details.',
      es: 'Se retiraron {amount} en Crédito Bonus porque la compra de la que venía fue reembolsada o revertida. Abre tu billetera de OxSteed Credit para ver los detalles.',
      fr: '{amount} en Crédit Bonus a été retiré parce que l’achat dont il venait a été remboursé ou annulé. Ouvrez votre portefeuille OxSteed Credit pour voir les détails.',
      ht: 'Yo retire {amount} nan Kredi Bonus paske acha li te soti a te ranbouse oswa anile. Louvri bous OxSteed Credit ou pou wè detay yo.',
      ar: 'تمت إزالة {amount} من الرصيد الإضافي لأن عملية الشراء التي جاء منها تم استردادها أو عكسها. افتح محفظة OxSteed Credit الخاصة بك لعرض التفاصيل.',
    },
  },
  // Savings circle consent and money notices. The circle name (and
  // payout amount) arrive preformatted via data.params.
  credit_circle_invited: {
    title: { en: 'Savings circle invitation', es: 'Invitación a un círculo de ahorro', fr: 'Invitation à un cercle d’épargne', ht: 'Envitasyon nan yon sèk epay', ar: 'دعوة إلى دائرة ادخار' },
    body: {
      en: 'You were invited to the savings circle {name}. Review the terms before you accept. No money moves until everyone accepts.',
      es: 'Te invitaron al círculo de ahorro {name}. Revisa las condiciones antes de aceptar. No se mueve dinero hasta que todas las personas acepten.',
      fr: 'Vous avez été invité au cercle d’épargne {name}. Lisez les conditions avant d’accepter. Aucun argent ne bouge avant que tout le monde accepte.',
      ht: 'Yo envite ou nan sèk epay {name}. Li kondisyon yo anvan ou aksepte. Pa gen lajan k ap bouje toutotan tout moun pa aksepte.',
      ar: 'تمت دعوتك إلى دائرة الادخار {name}. راجع الشروط قبل القبول. لا يتحرك أي مال حتى يقبل الجميع.',
    },
  },
  credit_circle_accepted: {
    title: { en: 'Savings circle invite accepted', es: 'Invitación al círculo aceptada', fr: 'Invitation au cercle acceptée', ht: 'Envitasyon sèk la aksepte', ar: 'تم قبول دعوة دائرة الادخار' },
    body: {
      en: 'A member accepted the savings circle {name}.',
      es: 'Una persona aceptó el círculo de ahorro {name}.',
      fr: 'Un membre a accepté le cercle d’épargne {name}.',
      ht: 'Yon manm aksepte sèk epay {name}.',
      ar: 'قبل أحد الأعضاء دائرة الادخار {name}.',
    },
  },
  credit_circle_declined: {
    title: { en: 'Savings circle invite declined', es: 'Invitación al círculo rechazada', fr: 'Invitation au cercle refusée', ht: 'Envitasyon sèk la refize', ar: 'تم رفض دعوة دائرة الادخار' },
    body: {
      en: 'A member declined the savings circle {name}. It cannot start. Cancel it and form a new circle if you still want one.',
      es: 'Una persona rechazó el círculo de ahorro {name}. No puede empezar. Cancélalo y forma un círculo nuevo si aún quieres uno.',
      fr: 'Un membre a refusé le cercle d’épargne {name}. Il ne peut pas commencer. Annulez-le et formez un nouveau cercle si vous en voulez toujours un.',
      ht: 'Yon manm refize sèk epay {name}. Li pa ka kòmanse. Anile l epi fòme yon nouvo sèk si ou toujou vle youn.',
      ar: 'رفض أحد الأعضاء دائرة الادخار {name}. لا يمكن أن تبدأ. ألغها وكوّن دائرة جديدة إذا كنت ما زلت تريد واحدة.',
    },
  },
  credit_circle_activated: {
    title: { en: 'Savings circle started', es: 'El círculo de ahorro empezó', fr: 'Le cercle d’épargne a commencé', ht: 'Sèk epay la kòmanse', ar: 'بدأت دائرة الادخار' },
    body: {
      en: 'Everyone accepted the savings circle {name}. It is now active.',
      es: 'Todas las personas aceptaron el círculo de ahorro {name}. Ya está activo.',
      fr: 'Tout le monde a accepté le cercle d’épargne {name}. Il est maintenant actif.',
      ht: 'Tout moun aksepte sèk epay {name}. Li aktif kounye a.',
      ar: 'قبل الجميع دائرة الادخار {name}. أصبحت نشطة الآن.',
    },
  },
  credit_circle_payout: {
    title: { en: 'Savings circle payout', es: 'Pago del círculo de ahorro', fr: 'Paiement du cercle d’épargne', ht: 'Peman sèk epay', ar: 'دفعة دائرة الادخار' },
    body: {
      en: 'You received {amount} from the savings circle {name}.',
      es: 'Recibiste {amount} del círculo de ahorro {name}.',
      fr: 'Vous avez reçu {amount} du cercle d’épargne {name}.',
      ht: 'Ou resevwa {amount} nan sèk epay {name}.',
      ar: 'استلمت {amount} من دائرة الادخار {name}.',
    },
  },
  credit_circle_closed: {
    title: { en: 'Savings circle closed', es: 'Círculo de ahorro cerrado', fr: 'Cercle d’épargne fermé', ht: 'Sèk epay la fèmen', ar: 'أُغلقت دائرة الادخار' },
    body: {
      en: 'The savings circle {name} closed. Any current-cycle contribution you made was refunded to your wallet.',
      es: 'El círculo de ahorro {name} se cerró. Cualquier aporte del ciclo actual que hayas hecho se devolvió a tu billetera.',
      fr: 'Le cercle d’épargne {name} est fermé. Toute contribution du cycle en cours que vous avez faite a été remboursée dans votre portefeuille.',
      ht: 'Sèk epay {name} fèmen. Nenpòt kontribisyon sik aktyèl ou te fè yo remèt ou nan bous ou.',
      ar: 'أُغلقت دائرة الادخار {name}. تم رد أي مساهمة في الدورة الحالية قمت بها إلى محفظتك.',
    },
  },
  // Monthly statement issuance (workstream 1). The body is intentionally free
  // of amounts, balances and digits: the email carries only an
  // authenticated link; figures live behind the login.
  statement_ready: {
    title: {
      en: 'Your statement is ready',
      fr: 'Votre relevé est prêt',
      es: 'Tu estado de cuenta está listo',
      ht: 'Releve ou pare',
      ar: 'كشف حسابك جاهز',
    },
    body: {
      en: 'Your monthly statement is ready. Sign in to your account to view and download it.',
      fr: 'Votre relevé mensuel est prêt. Connectez-vous à votre compte pour le consulter et le télécharger.',
      es: 'Tu estado de cuenta mensual está listo. Inicia sesión en tu cuenta para verlo y descargarlo.',
      ht: 'Releve mansyèl ou pare. Konekte sou kont ou pou wè li epi telechaje li.',
      ar: 'كشف حسابك الشهري جاهز. سجّل الدخول إلى حسابك لعرضه وتنزيله.',
    },
  },
  // Statement amendment publication (workstream 3). Like statement_ready, the
  // body carries no amounts, balances or digits: the email carries only an
  // authenticated link; figures live behind the login.
  statement_amended: {
    title: {
      en: 'A corrected statement is ready',
      fr: 'Une version corrigée de votre relevé est prête',
      es: 'Una versión corregida de tu estado de cuenta está lista',
      ht: 'Yon vèsyon korije releve ou pare',
      ar: 'نسخة مصححة من كشف حسابك جاهزة',
    },
    body: {
      en: 'A correction was approved for one of your statements. Sign in to your account to view and download the corrected version.',
      fr: 'Une correction a été approuvée pour l’un de vos relevés. Connectez-vous à votre compte pour consulter et télécharger la version corrigée.',
      es: 'Se aprobó una corrección para uno de tus estados de cuenta. Inicia sesión en tu cuenta para ver y descargar la versión corregida.',
      ht: 'Yo apwouve yon koreksyon pou youn nan releve ou yo. Konekte sou kont ou pou wè epi telechaje vèsyon korije a.',
      ar: 'تمت الموافقة على تصحيح لأحد كشوفات حسابك. سجّل الدخول إلى حسابك لعرض النسخة المصححة وتنزيلها.',
    },
  },
  // G14-B12 (D-857): a snapshot decision reaches the snapshot's account
  // owner. One type for both outcomes; the body is parameterized through
  // the S-19 shape (data.params.decision, approved/denied so both words
  // localize through staffDecisionName). No amounts or figures: the email
  // carries only an authenticated link, like statement_ready.
  statement_snapshot_decided: {
    title: {
      en: 'Statement snapshot decision',
      fr: 'Décision sur l’instantané du relevé',
      es: 'Decisión sobre la instantánea del estado de cuenta',
      ht: 'Desizyon sou snapshot releve a',
      ar: 'قرار بشأن لقطة كشف الحساب',
    },
    body: {
      en: 'Your statement snapshot was {{decision}}. Open your statements to see the decision.',
      fr: 'Votre instantané de relevé a été {{decision}}. Ouvrez vos relevés pour voir la décision.',
      es: 'La instantánea de tu estado de cuenta fue {{decision}}. Abre tus estados de cuenta para ver la decisión.',
      ht: 'Snapshot releve ou a te {{decision}}. Louvri releve ou yo pou wè desizyon an.',
      ar: 'قرار جديد بشأن لقطة كشف حسابك: {{decision}}. افتح كشوفات حسابك لعرض القرار.',
    },
  },
  // Group 14 Slice 5d (716, D-430): a new audit request reaches the
  // bookkeeper/admin queue. The body carries no amounts or figures.
  audit_request_received: {
    title: {
      en: 'New audit request',
      fr: 'Nouvelle demande d’audit',
      es: 'Nueva solicitud de auditoría',
      ht: 'Nouvo demann odit',
      ar: 'طلب تدقيق جديد',
    },
    body: {
      en: 'A new audit request was filed. Open the audit queue to review it.',
      fr: 'Une nouvelle demande d’audit a été déposée. Ouvrez la file d’audit pour l’examiner.',
      es: 'Se presentó una nueva solicitud de auditoría. Abre la cola de auditoría para revisarla.',
      ht: 'Yo te depoze yon nouvo demann odit. Louvri ke odit la pou revize li.',
      ar: 'تم تقديم طلب تدقيق جديد. افتح قائمة التدقيق لمراجعته.',
    },
  },
  // Group 14 Slice 5i (745, D-788): the audit review is complete. The
  // body stays generic; the request title rides in data.
  audit_review_completed: {
    title: {
      en: 'Review complete',
      fr: 'Examen terminé',
      es: 'Revisión completada',
      ht: 'Revizyon an fini',
      ar: 'اكتملت المراجعة',
    },
    body: {
      en: 'The audit review is complete. Open the request to see the receipt and the final evidence package.',
      fr: 'L’examen d’audit est terminé. Ouvrez la demande pour voir le reçu et le dossier final de preuves.',
      es: 'La revisión de auditoría está completa. Abre la solicitud para ver el recibo y el paquete final de evidencia.',
      ht: 'Revizyon odit la fini. Louvri demann lan pou wè resi a ak pake final prèv yo.',
      ar: 'اكتملت مراجعة التدقيق. افتح الطلب لعرض الإيصال وحزمة الأدلة النهائية.',
    },
  },
  // G14-A2 (D-847): mid-flight audit notices. Bodies stay generic; the
  // request title rides in data, never interpolated into the body.
  audit_share_granted: {
    title: {
      en: 'You were granted audit access',
      fr: 'Accès d’audit accordé',
      es: 'Se te otorgó acceso de auditoría',
      ht: 'Yo ba ou aksè pou odit',
      ar: 'تم منحك حق الوصول إلى التدقيق',
    },
    body: {
      en: 'You were granted access to review an audit request. Open the request to see the approved evidence.',
      fr: 'Un accès vous a été accordé pour examiner une demande d’audit. Ouvrez la demande pour voir les preuves approuvées.',
      es: 'Se te otorgó acceso para revisar una solicitud de auditoría. Abre la solicitud para ver la evidencia aprobada.',
      ht: 'Yo ba ou aksè pou revize yon demann odit. Louvri demann lan pou wè prèv ki apwouve yo.',
      ar: 'تم منحك حق الوصول لمراجعة طلب تدقيق. افتح الطلب لعرض الأدلة المعتمدة.',
    },
  },
  audit_message_received: {
    title: {
      en: 'New message on your audit request',
      fr: 'Nouveau message sur votre demande d’audit',
      es: 'Nuevo mensaje en tu solicitud de auditoría',
      ht: 'Nouvo mesaj sou demann odit ou',
      ar: 'رسالة جديدة على طلب التدقيق الخاص بك',
    },
    body: {
      en: 'A new message was posted on an audit request. Open the request to read it.',
      fr: 'Un nouveau message a été publié sur une demande d’audit. Ouvrez la demande pour le lire.',
      es: 'Se publicó un nuevo mensaje en una solicitud de auditoría. Abre la solicitud para leerlo.',
      ht: 'Yo poste yon nouvo mesaj sou yon demann odit. Louvri demann lan pou li li.',
      ar: 'تم نشر رسالة جديدة على طلب تدقيق. افتح الطلب لقراءتها.',
    },
  },
  audit_receipt_recorded: {
    title: {
      en: 'Auditor confirmed receipt',
      fr: 'Réception confirmée par l’auditeur',
      es: 'El auditor confirmó la recepción',
      ht: 'Oditè a konfime li resevwa li',
      ar: 'أكّد المدقق الاستلام',
    },
    body: {
      en: 'The reviewing auditor confirmed receipt of the approved evidence package. Open the request to see the receipt.',
      fr: 'L’auditeur chargé de l’examen a confirmé la réception du dossier de preuves approuvées. Ouvrez la demande pour voir le reçu.',
      es: 'El auditor revisor confirmó la recepción del paquete de evidencia aprobada. Abre la solicitud para ver el recibo.',
      ht: 'Oditè k ap revize a konfime li resevwa pake prèv ki apwouve yo. Louvri demann lan pou wè resi a.',
      ar: 'أكّد المدقق المراجع استلام حزمة الأدلة المعتمدة. افتح الطلب لعرض الإيصال.',
    },
  },
  food_order_accepted: {
    title: {
      en: 'Order confirmed',
      fr: 'Commande confirmée',
      es: 'Pedido confirmado',
      ht: 'Kòmand lan konfime',
      ar: 'تم تأكيد الطلب',
    },
    body: {
      en: 'The restaurant confirmed your order and will start preparing it.',
      fr: 'Le restaurant a confirmé votre commande et va commencer à la préparer.',
      es: 'El restaurante confirmó tu pedido y comenzará a prepararlo.',
      ht: 'Restoran an konfime kòmand ou epi pral kòmanse prepare li.',
      ar: 'أكّد المطعم طلبك وسيبدأ في تحضيره.',
    },
  },
  food_order_preparing: {
    title: {
      en: 'Your food is being prepared',
      fr: 'Votre repas est en préparation',
      es: 'Tu comida se está preparando',
      ht: 'Y ap prepare manje ou',
      ar: 'يتم تحضير طعامك الآن',
    },
    body: {
      en: 'The kitchen started working on your order.',
      fr: 'La cuisine a commencé à préparer votre commande.',
      es: 'La cocina comenzó a preparar tu pedido.',
      ht: 'Kwizin nan kòmanse travay sou kòmand ou.',
      ar: 'بدأ المطبخ في تحضير طلبك.',
    },
  },
  cart_recovery: {
    title: {
      en: 'Your order is still waiting',
      fr: 'Votre commande vous attend',
      es: 'Tu pedido sigue esperando',
      ht: 'Kòmand ou ap tann ou toujou',
      ar: 'طلبك ما زال بانتظارك',
    },
    body: {
      en: 'You left items in your cart. Tap to pick up right where you left off.',
      fr: 'Vous avez laissé des articles dans votre panier. Touchez pour reprendre où vous vous étiez arrêté.',
      es: 'Dejaste artículos en tu carrito. Toca para continuar donde lo dejaste.',
      ht: 'Ou te kite atik nan panye ou. Peze pou kontinye kote ou te ye a.',
      ar: 'تركت عناصر في سلتك. اضغط للمتابعة من حيث توقفت.',
    },
  },
  draft_recovery: {
    title: {
      en: 'Finish posting your job',
      fr: 'Terminez la publication de votre annonce',
      es: 'Termina de publicar tu trabajo',
      ht: 'Fini pibliye djòb ou',
      ar: 'أكمل نشر وظيفتك',
    },
    body: {
      en: 'Your draft is saved. Finish posting to start receiving bids.',
      fr: 'Votre brouillon est enregistré. Terminez la publication pour recevoir des offres.',
      es: 'Tu borrador está guardado. Termina de publicarlo para recibir ofertas.',
      ht: 'Bouyon ou an sove. Fini pibliye li pou kòmanse resevwa òf.',
      ar: 'مسودتك محفوظة. أكمل النشر لبدء تلقي العروض.',
    },
  },
  new_login_detected: {
    title: {
      en: 'New login detected on your account',
      fr: 'Nouvelle connexion détectée sur votre compte',
      es: 'Nuevo inicio de sesión detectado en tu cuenta',
      ht: 'Yon nouvo koneksyon idantifye sou kont ou',
      ar: 'تم اكتشاف تسجيل دخول جديد لحسابك',
    },
    body: {
      en: 'We detected a login from a new device or location.',
      fr: 'Nous avons détecté une connexion à partir d’un nouvel appareil ou d’un nouvel emplacement.',
      es: 'Hemos detectado un inicio de sesión desde un nuevo dispositivo o ubicación.',
      ht: 'Nou detekte yon koneksyon ki soti nan yon nouvo aparèy oswa kote.',
      ar: 'تم اكتشاف تسجيل دخول من جهاز جديد أو موقع جديد.',
    },
  },
  job_alert: {
    title: {
      en: 'New Job Alert',
      fr: 'Nouvelle annonce',
      es: 'Nueva alerta de trabajo',
      ht: 'Nouvo avètisman travay',
      ar: 'تنبيه عمل جديد',
    },
    body: {
      en: 'A new job matches your saved search.',
      fr: 'Une nouvelle annonce correspond à votre recherche enregistrée.',
      es: 'Un nuevo trabajo coincide con tu búsqueda guardada.',
      ht: 'Yon nouvo travay matche ak rechèch ki anrejistre ou a.',
      ar: 'يوجد وظيفة جديدة تتطابق مع بحثك المحفوظ.',
    },
  },
  helper_alert: {
    title: {
      en: 'New Helper Alert',
      fr: 'Nouvelle alerte aidant',
      es: 'Nueva alerta de ayudante',
      ht: 'Nouvo avètisman edè',
      ar: 'تنبيه مساعد جديد',
    },
    body: {
      en: 'A new helper matches your saved search.',
      fr: 'Un nouvel aidant correspond à votre recherche enregistrée.',
      es: 'Un nuevo ayudante coincide con tu búsqueda guardada.',
      ht: 'Yon nouvo edè matche ak rechèch ki anrejistre ou a.',
      ar: 'يوجد مساعد جديد يتطابق مع بحثك المحفوظ.',
    },
  },
  tool_alert: {
    title: {
      en: 'New Tool Alert',
      fr: 'Nouvelle alerte outil',
      es: 'Nueva alerta de herramienta',
      ht: 'Nouvo avètisman zouti',
      ar: 'تنبيه أداة جديد',
    },
    body: {
      en: 'A new tool matches your saved search.',
      fr: 'Un nouvel outil correspond à votre recherche enregistrée.',
      es: 'Una nueva herramienta coincide con tu búsqueda guardada.',
      ht: 'Yon nouvo zouti matche ak rechèch ki anrejistre ou a.',
      ar: 'توجد أداة جديدة تتطابق مع بحثك المحفوظ.',
    },
  },
  invoice_resend: {
    title: {
      en: 'Invoice',
      fr: 'Facture',
      es: 'Factura',
      ht: 'Bòdwo',
      ar: 'فاتورة',
    },
    body: {
      en: 'Your invoice',
      fr: 'Votre facture',
      es: 'Tu factura',
      ht: 'Bòdwo ou',
      ar: 'فاتورتك',
    },
  },
  intake_request_received: {
    title: {
      en: 'New intake request',
      fr: 'Nouvelle demande d\u2019admission',
      es: 'Nueva solicitud de admisión',
      ht: 'Nouvo demann admisyon',
      ar: 'طلب استلام جديد',
    },
    body: {
      en: 'A new intake request needs triage. Open your operations tab to review it.',
      fr: 'Une nouvelle demande d\u2019admission doit \u00eatre tri\u00e9e. Ouvrez votre onglet op\u00e9rations pour l\u2019examiner.',
      es: 'Una nueva solicitud de admisión necesita clasificación. Abre tu pestaña de operaciones para revisarla.',
      ht: 'Yon nouvo demann admisyon bezwen triyaj. Louvri onglet operasyon ou a pou verifye li.',
      ar: 'طلب استلام جديد يحتاج إلى فرز. افتح علامة تبويب العمليات لمراجعته.',
    },
  },
  maintenance_request_assigned: {
    title: {
      en: 'Maintenance request assigned to you',
      fr: 'Demande de maintenance assignée',
      es: 'Solicitud de mantenimiento asignada',
      ht: 'Demann antretyen asiyen ba ou',
      ar: 'تم إسناد طلب صيانة إليك',
    },
    body: {
      en: 'A maintenance request was assigned to you. Open your assigned queue to review it.',
      fr: 'Une demande de maintenance vous a été assignée. Ouvrez votre file assignée pour l\u2019examiner.',
      es: 'Se te asignó una solicitud de mantenimiento. Abre tu cola de asignaciones para revisarla.',
      ht: 'Yo asiyen yon demann antretyen ba ou. Louvri lis asiyen ou a pou verifye li.',
      ar: 'تم إسناد طلب صيانة إليك. افتح قائمة المهام المسندة لمراجعته.',
    },
  },
  job_recurring_posted: {
    title: {
      en: 'Recurring job reposted',
      fr: 'Offre récurrente republiée',
      es: 'Trabajo recurrente republicado',
      ht: 'Travay repibliye regilyèman',
      ar: 'تم نشر الوظيفة المتكررة مرة أخرى',
    },
    body: {
      en: 'One of your recurring jobs was reposted.',
      fr: 'L’un de vos travaux récurrents a été republié.',
      es: 'Uno de tus trabajos recurrentes se publicó nuevamente.',
      ht: 'Yonn nan travay ou yo ki repete yo te repibliye.',
      ar: 'تم إعادة نشر أحد وظائفك المتكررة.',
    },
  },
  reengagement_nudge: {
    title: {
      en: 'Need help again?',
      fr: 'Besoin d’aide à nouveau ?',
      es: '¿Necesitas ayuda de nuevo?',
      ht: 'Ou bezwen èd ankò?',
      ar: 'هل تحتاج مساعدة مرة أخرى؟',
    },
    body: {
      en: 'It has been a while — we have helpers ready for your next task.',
      fr: 'Cela fait un moment — nous avons des experts prêts pour votre prochaine mission.',
      es: 'Ha pasado un tiempo; tenemos ayudantes listos para tu próxima tarea.',
      ht: 'Sa fè yon tan — nou gen èd pou pwochen travay ou a.',
      ar: 'لقد مضى بعض الوقت — لدينا مساعدون جاهزون لمهمتك التالية.',
    },
  },
  booking_confirmation: {
    title: {
      en: 'Booking Confirmation',
      fr: 'Confirmation de réservation',
      es: 'Confirmación de reserva',
      ht: 'Konfimasyon rezèvasyon',
      ar: 'تأكيد الحجز',
    },
    body: {
      en: 'Your booking for %{toolName} has been submitted and is pending owner approval.',
      fr: 'Votre réservation pour %{toolName} a été soumise et attend l\'approbation du propriétaire.',
      es: 'Tu reserva para %{toolName} se ha enviado y está pendiente de aprobación del propietario.',
      ht: 'Rezèvasyon ou pou %{toolName} deja soumèt epi li rete tann apwobasyon pwopriyetè a.',
      ar: 'تم تقديم حجزك لـ%{toolName} وهو بانتظار موافقة المالك.',
    },
  },
  booking_request_new: {
    title: {
      en: 'New Booking Request',
      fr: 'Nouvelle demande de réservation',
      es: 'Nueva solicitud de reserva',
      ht: 'Nouvo demann rezèvasyon',
      ar: 'طلب حجز جديد',
    },
    body: {
      en: '%{customerName} has requested to book your %{toolName}.',
      fr: '%{customerName} a demandé à réserver votre %{toolName}.',
      es: '%{customerName} solicitó reservar tu %{toolName}.',
      ht: '%{customerName} mande pou lwe %{toolName} ou a.',
      ar: 'طلب %{customerName} حجز %{toolName} الخاص بك.',
    },
  },
  booking_accepted: {
    title: {
      en: 'Booking Request Accepted',
      fr: 'Demande de réservation acceptée',
      es: 'Solicitud de reserva aceptada',
      ht: 'Demann rezèvasyon an aksepte',
      ar: 'تم قبول طلب الحجز',
    },
    body: {
      en: 'Your request has been accepted.',
      fr: 'Votre demande a été acceptée.',
      es: 'Tu solicitud ha sido aceptada.',
      ht: 'Demann ou anseye.',
      ar: 'تم قبول طلبك.',
    },
  },
  // Group 1, item 14: booking-level reschedule proposals. The body
  // carries the proposed window; the booking itself moves only on accept.
  booking_reschedule_proposed: {
    title: {
      en: 'Reschedule Proposed',
      fr: 'Nouvel horaire proposé',
      es: 'Cambio de horario propuesto',
      ht: 'Yo pwopoze yon lòt lè',
      ar: 'اقتراح موعد جديد',
    },
    body: {
      en: 'A new time was proposed for your booking. Review it and accept or decline.',
      fr: 'Un nouvel horaire a été proposé pour votre réservation. Examinez-le et acceptez ou refusez.',
      es: 'Se propuso una nueva hora para tu reserva. Revísala y acepta o rechaza.',
      ht: 'Yo pwopoze yon lòt lè pou rezervasyon ou an. Gade li epi aksepte oswa refize li.',
      ar: 'تم اقتراح موعد جديد لحجزك. راجعه واقبل أو ارفض.',
    },
  },
  booking_reschedule_accepted: {
    title: {
      en: 'Reschedule Accepted',
      fr: 'Nouvel horaire accepté',
      es: 'Cambio de horario aceptado',
      ht: 'Yo aksepte lòt lè a',
      ar: 'تم قبول الموعد الجديد',
    },
    body: {
      en: 'The rescheduled time was accepted. Your booking has moved to the new time.',
      fr: 'Le nouvel horaire a été accepté. Votre réservation a été déplacée.',
      es: 'El nuevo horario fue aceptado. Tu reserva se movió a la nueva hora.',
      ht: 'Yo aksepte lòt lè a. Rezèvasyon ou an deplase nan nouvo lè a.',
      ar: 'تم قبول الموعد الجديد. تم نقل حجزك إلى الموعد الجديد.',
    },
  },
  booking_reschedule_declined: {
    title: {
      en: 'Reschedule Declined',
      fr: 'Nouvel horaire refusé',
      es: 'Cambio de horario rechazado',
      ht: 'Yo refize lòt lè a',
      ar: 'تم رفض الموعد الجديد',
    },
    body: {
      en: 'The proposed new time was declined. Your booking stays at its original time.',
      fr: 'Le nouvel horaire proposé a été refusé. Votre réservation reste à son horaire initial.',
      es: 'La nueva hora propuesta fue rechazada. Tu reserva se mantiene en su hora original.',
      ht: 'Yo refize lòt lè yo te pwopoze a. Rezèvasyon ou an rete nan lè orijinal li.',
      ar: 'تم رفض الموعد الجديد المقترح. يبقى حجزك في موعده الأصلي.',
    },
  },
  // Group 1, item 10: the customer set a response deadline and it passed
  // with the request still unquoted.
  quote_deadline_passed: {
    title: {
      en: 'Quote Deadline Passed',
      fr: 'Délai de devis dépassé',
      es: 'Plazo de cotización vencido',
      ht: 'Dat limit pou devis la pase',
      ar: 'انتهت مهلة عرض السعر',
    },
    body: {
      en: 'The response deadline on your quote request has passed with no quote yet.',
      fr: 'Le délai de réponse de votre demande de devis est dépassé sans devis reçu.',
      es: 'El plazo de respuesta de tu solicitud de cotización venció sin recibir cotización.',
      ht: 'Dat limit pou repons demann devis ou an pase san ou pa resevwa devis.',
      ar: 'انتهت مهلة الرد على طلب عرض السعر الخاص بك دون تلقي عرض سعر بعد.',
    },
  },
  // Group 1, item 28 (G1-B3): the owner of a personal-care need is
  // reminded once, the day before the need activates, that it posts for
  // helpers tomorrow. The body interpolates the need title via params.
  planned_need_reminder: {
    title: {
      en: 'Personal care reminder',
      fr: 'Rappel de soin personnel',
      es: 'Recordatorio de cuidado personal',
      ht: 'Rapèl swen pèsonèl',
      ar: 'تذكير بالعناية الشخصية',
    },
    body: {
      en: 'Your personal care need {title} is coming up tomorrow and will be posted for helpers then. Review or cancel it now if your plans changed.',
      fr: 'Votre besoin de soin personnel {title} arrive demain et sera publié pour les prestataires. Vérifiez-le ou annulez-le maintenant si vos plans ont changé.',
      es: 'Tu necesidad de cuidado personal {title} es mañana y se publicará para los ayudantes. Revísala o cancélala ahora si tus planes cambiaron.',
      ht: 'Bezwen swen pèsonèl ou {title} ap vini demen epi li pral pibliye pou asistan yo. Verifye li oswa anile li kounye a si plan ou yo chanje.',
      ar: 'إن حاجة العناية الشخصية الخاصة بك {title} ستحين غداً وستُنشر للمساعدين حينها. راجعها أو ألغِها الآن إذا تغيرت خططك.',
    },
  },
  // Group 1, item 28 (G1-D13, D-1899): the overdue catch-up for a
  // personal-care need whose activation day passed without a reminder.
  // Same title as the due-soon reminder; the body says past due, never
  // "coming up tomorrow".
  planned_need_reminder_overdue: {
    title: {
      en: 'Personal care reminder',
      fr: 'Rappel de soin personnel',
      es: 'Recordatorio de cuidado personal',
      ht: 'Rapèl swen pèsonèl',
      ar: 'تذكير بالعناية الشخصية',
    },
    body: {
      en: 'Your personal care need {title} is past due and has not been posted for helpers yet. Review or cancel it now if your plans changed.',
      fr: 'Votre besoin de soin personnel {title} est en retard et n’a pas encore été publié pour les prestataires. Vérifiez-le ou annulez-le maintenant si vos plans ont changé.',
      es: 'Tu necesidad de cuidado personal {title} está vencida y aún no se ha publicado para los ayudantes. Revísala o cancélala ahora si tus planes cambiaron.',
      ht: 'Bezwen swen pèsonèl ou {title} an reta epi li poko pibliye pou asistan yo. Verifye li oswa anile li kounye a si plan ou yo chanje.',
      ar: 'إن حاجة العناية الشخصية الخاصة بك {title} متأخرة ولم تُنشر للمساعدين بعد. راجعها أو ألغِها الآن إذا تغيرت خططك.',
    },
  },
  // G1R3-B2 (D-2117): a planned-need posting expired before a hire.
  // The sweep released the Credit hold and paused the need; the body
  // says exactly that and points at the job, whose Repost path stays.
  planned_need_job_expired: {
    title: {
      en: 'Your planned job posting expired',
      fr: 'Votre annonce de tâche planifiée a expiré',
      es: 'Tu publicación de trabajo planificado venció',
      ht: 'Piblikasyon travay planifye ou a ekspire',
      ar: 'انتهت صلاحية إعلان وظيفتك المخططة',
    },
    body: {
      en: 'The posting for {title} expired before a helper was hired. Any Credit held for it was released, and the need is paused so you can review, re-fund, or cancel it.',
      fr: "L'annonce pour {title} a expiré avant l'embauche d'un prestataire. Tout crédit retenu a été libéré et le besoin est en pause pour que vous puissiez le revoir, le refinancer ou l'annuler.",
      es: 'La publicación de {title} venció antes de contratar a un ayudante. Todo el crédito retenido fue liberado y la necesidad quedó en pausa para que puedas revisarla, volver a financiarla o cancelarla.',
      ht: 'Piblikasyon pou {title} ekspire anvan yo te anboche yon edè. Tout kredi ki te kenbe a lage, epi bezwen an an poz pou ou ka revize li, finanse li ankò, oswa anile li.',
      ar: 'انتهت صلاحية إعلان {title} قبل توظيف مساعد. تم تحرير أي رصيد محتجَز له، والحاجة متوقفة مؤقتًا حتى تتمكن من مراجعتها أو إعادة تمويلها أو إلغائها.',
    },
  },
  // oil change or service is due or due soon. The body names the
  // vehicle via params; the kind and status ride in data, and Car Care
  // renders the exact derivation. One type for both kinds and both
  // statuses: the recipient action is the same (open Car Care).
  vehicle_service_reminder: {
    title: {
      en: 'Vehicle service reminder',
      fr: 'Rappel d’entretien du véhicule',
      es: 'Recordatorio de servicio del vehículo',
      ht: 'Rapèl antretyen machin',
      ar: 'تذكير بصيانة المركبة',
    },
    body: {
      en: 'Your {vehicle} is due for service, or coming due soon. Open Car Care to see what is due.',
      fr: 'Votre {vehicle} doit être entretenu, ou le devra bientôt. Ouvrez Car Care pour voir ce qui est dû.',
      es: 'Tu {vehicle} necesita servicio, o lo necesitará pronto. Abre Car Care para ver qué se debe.',
      ht: 'Machin ou {vehicle} bezwen antretyen, oswa li prèt pou li. Louvri Car Care pou wè sa ki dwe fèt.',
      ar: 'مركبتك {vehicle} مستحقة للصيانة أو ستستحق قريباً. افتح Car Care لمعرفة ما هو مستحق.',
    },
  },
  // Group 4 Slice C (166-170): counterparty notices for the helper-quote
  // negotiation flow. Bodies stay generic (no names or amounts); the
  // job and quote ride in data with an action_url to the job page.
  helper_quote_received: {
    title: {
      en: 'New quote on your job',
      fr: 'Nouveau devis sur votre annonce',
      es: 'Nueva cotización en tu trabajo',
      ht: 'Yon nouvo estimasyon sou travay ou',
      ar: 'عرض سعر جديد على وظيفتك',
    },
    body: {
      en: 'A helper sent an itemized quote for your job.',
      fr: 'Un prestataire a envoyé un devis détaillé pour votre annonce.',
      es: 'Un ayudante envió una cotización detallada para tu trabajo.',
      ht: 'Yon asistan voye yon estimasyon detaye pou travay ou.',
      ar: 'أرسل أحد المساعدين عرض سعر مفصل لوظيفتك.',
    },
  },
  helper_quote_revised: {
    title: {
      en: 'A quote was revised',
      fr: 'Un devis a été révisé',
      es: 'Se revisó una cotización',
      ht: 'Yo revize yon estimasyon',
      ar: 'تمت مراجعة عرض سعر',
    },
    body: {
      en: 'A helper updated their itemized quote for your job.',
      fr: 'Un prestataire a mis à jour son devis détaillé pour votre annonce.',
      es: 'Un ayudante actualizó su cotización detallada para tu trabajo.',
      ht: 'Yon asistan mete estimasyon detaye li pou travay ou a ajou.',
      ar: 'قام أحد المساعدين بتحديث عرض السعر المفصل لوظيفتك.',
    },
  },
  helper_quote_counter_proposed: {
    title: {
      en: 'New counteroffer on your quote',
      fr: 'Nouvelle contre-offre sur votre devis',
      es: 'Nueva contraoferta en tu cotización',
      ht: 'Yon nouvo kont-òf sou estimasyon ou',
      ar: 'عرض مضاد جديد على عرض السعر الخاص بك',
    },
    body: {
      en: 'The customer proposed a counteroffer on your quote.',
      fr: 'Le client a proposé une contre-offre sur votre devis.',
      es: 'El cliente propuso una contraoferta en tu cotización.',
      ht: 'Kliyan an te pwopoze yon kont-òf sou estimasyon ou.',
      ar: 'اقترح العميل عرضا مضادا على عرض السعر الخاص بك.',
    },
  },
  helper_quote_counter_accepted: {
    title: {
      en: 'Counteroffer accepted',
      fr: 'Contre-offre acceptée',
      es: 'Contraoferta aceptada',
      ht: 'Yo aksepte kont-òf la',
      ar: 'تم قبول العرض المضاد',
    },
    body: {
      en: 'The helper accepted your counteroffer and issued a revised quote.',
      fr: 'Le prestataire a accepté votre contre-offre et émis un devis révisé.',
      es: 'El ayudante aceptó tu contraoferta y emitió una cotización revisada.',
      ht: 'Asistan an te aksepte kont-òf ou epi li voye yon estimasyon revize.',
      ar: 'قبل المساعد عرضك المضاد وأصدر عرض سعر منقحا.',
    },
  },
  helper_quote_counter_declined: {
    title: {
      en: 'Counteroffer declined',
      fr: 'Contre-offre refusée',
      es: 'Contraoferta rechazada',
      ht: 'Yo refize kont-òf la',
      ar: 'تم رفض العرض المضاد',
    },
    body: {
      en: 'The helper declined your counteroffer. The original quote still stands.',
      fr: 'Le prestataire a refusé votre contre-offre. Le devis initial reste valable.',
      es: 'El ayudante rechazó tu contraoferta. La cotización original sigue vigente.',
      ht: 'Asistan an te refize kont-òf ou. Estimasyon orijinal la toujou valab.',
      ar: 'رفض المساعد عرضك المضاد. عرض السعر الأصلي ما زال قائما.',
    },
  },
  helper_quote_accepted: {
    title: {
      en: 'Your quote was accepted',
      fr: 'Votre devis a été accepté',
      es: 'Tu cotización fue aceptada',
      ht: 'Yo aksepte estimasyon ou',
      ar: 'تم قبول عرض السعر الخاص بك',
    },
    body: {
      en: 'The customer accepted your quote.',
      fr: 'Le client a accepté votre devis.',
      es: 'El cliente aceptó tu cotización.',
      ht: 'Kliyan an te aksepte estimasyon ou.',
      ar: 'قبل العميل عرض السعر الخاص بك.',
    },
  },
  helper_quote_declined: {
    title: {
      en: 'Your quote was declined',
      fr: 'Votre devis a été refusé',
      es: 'Tu cotización fue rechazada',
      ht: 'Yo refize estimasyon ou',
      ar: 'تم رفض عرض السعر الخاص بك',
    },
    body: {
      en: 'The customer declined your quote.',
      fr: 'Le client a refusé votre devis.',
      es: 'El cliente rechazó tu cotización.',
      ht: 'Kliyan an te refize estimasyon ou.',
      ar: 'رفض العميل عرض السعر الخاص بك.',
    },
  },
  // Slice B BO-17: the business that sent a quote is told who answered
  // it. The responder typed their own name on the public page, so the
  // body names them; the quote title rides in params.
  business_quote_accepted: {
    title: {
      en: 'Your quote was accepted',
      fr: 'Votre devis a été accepté',
      es: 'Tu cotización fue aceptada',
      ht: 'Yo aksepte devis ou',
      ar: 'تم قبول عرض السعر الخاص بك',
    },
    body: {
      en: '{responderName} accepted your quote "{quoteTitle}".',
      fr: '{responderName} a accepté votre devis « {quoteTitle} ».',
      es: '{responderName} aceptó tu cotización "{quoteTitle}".',
      ht: '{responderName} aksepte devis ou "{quoteTitle}".',
      ar: 'قبل {responderName} عرض السعر "{quoteTitle}".',
    },
  },
  business_quote_declined: {
    title: {
      en: 'Your quote was declined',
      fr: 'Votre devis a été refusé',
      es: 'Tu cotización fue rechazada',
      ht: 'Yo refize devis ou',
      ar: 'تم رفض عرض السعر الخاص بك',
    },
    body: {
      en: '{responderName} declined your quote "{quoteTitle}".',
      fr: '{responderName} a refusé votre devis « {quoteTitle} ».',
      es: '{responderName} rechazó tu cotización "{quoteTitle}".',
      ht: '{responderName} refize devis ou "{quoteTitle}".',
      ar: 'رفض {responderName} عرض السعر "{quoteTitle}".',
    },
  },
  // Group 4 Slice B (164): the helper's pending bid expires within 24 hours.
  // The body carries no hour count (the server catalog has no plural
  // forms); the exact deadline is shown on /my-bids by BidDeadlineNotice.
  bid_deadline_reminder: {
    title: {
      en: 'Your bid expires soon',
      fr: 'Votre offre expire bientôt',
      es: 'Tu oferta vence pronto',
      ht: 'Òf ou a prèt pou ekspire',
      ar: 'عرضك ينتهي قريبًا',
    },
    body: {
      en: 'Your bid on "{jobTitle}" expires within 24 hours. Review it before the deadline.',
      fr: 'Votre offre sur « {jobTitle} » expire dans moins de 24 heures. Vérifiez-la avant la date limite.',
      es: 'Tu oferta en "{jobTitle}" vence en menos de 24 horas. Revísala antes de la fecha límite.',
      ht: 'Òf ou sou "{jobTitle}" ap ekspire nan mwens pase 24 èdtan. Revize li anvan dat limit la.',
      ar: 'عرضك على "{jobTitle}" ينتهي خلال أقل من 24 ساعة. راجعه قبل الموعد النهائي.',
    },
  },
  // Group 12 Slice 3e (625): a franchise standard was updated to a new
  // version; the member has not yet acknowledged it.
  franchise_standard_updated: {
    title: {
      en: 'A franchise standard changed',
      fr: 'Un standard de franchise a changé',
      es: 'Un estándar de franquicia cambió',
      ht: 'Yon estanda franchiz chanje',
      ar: 'تغيّر أحد معايير الامتياز',
    },
    body: {
      en: '"{standardTitle}" was updated to version {version}. Please review and acknowledge it.',
      fr: '« {standardTitle} » a été mis à jour vers la version {version}. Veuillez le relire et le confirmer.',
      es: '«{standardTitle}» se actualizó a la versión {version}. Revísalo y confírmalo, por favor.',
      ht: '«{standardTitle}» te mete ajou nan vèsyon {version}. Tanpri reli li epi konfime li.',
      ar: 'تم تحديث «{standardTitle}» إلى الإصدار {version}. يُرجى مراجعته وتأكيده.',
    },
  },
  // G12-A1 (D-640): a territory invitation — the invitee answers on the
  // accept page the notice links to.
  franchise_territory_invitation: {
    title: {
      en: 'Territory invitation',
      fr: 'Invitation au territoire',
      es: 'Invitación al territorio',
      ht: 'Envitasyon teritwa',
      ar: 'دعوة إلى الإقليم',
    },
    body: {
      en: '{inviterName} invited you to join a franchise territory. Review the invitation to accept or decline.',
      fr: '{inviterName} vous a invité à rejoindre un territoire de franchise. Examinez l’invitation pour accepter ou refuser.',
      es: '{inviterName} te invitó a unirte a un territorio de franquicia. Revisa la invitación para aceptar o rechazar.',
      ht: '{inviterName} envite ou pou ou rantre nan yon teritwa franchiz. Gade envitasyon an pou aksepte oswa refize li.',
      ar: 'دعاك {inviterName} للانضمام إلى إقليم امتياز. راجع الدعوة للقبول أو الرفض.',
    },
  },
  // G12-A3 (D-644): the applicant is told about the five events they were
  // never notified of — status change, territory offer, interview proposed,
  // document reviewed, HQ follow-up reply.
  franchise_application_status_changed: {
    title: {
      en: 'Your franchise application was updated',
      fr: 'Votre demande de franchise a été mise à jour',
      es: 'Tu solicitud de franquicia se actualizó',
      ht: 'Aplikasyon frankti ou te mete ajou',
      ar: 'تم تحديث طلب الفرع الخاص بك',
    },
    body: {
      en: 'Your franchise application status changed to {status}. Open your application to see the details.',
      fr: 'Le statut de votre demande de franchise est passé à {status}. Ouvrez votre demande pour voir les détails.',
      es: 'El estado de tu solicitud de franquicia cambió a {status}. Abre tu solicitud para ver los detalles.',
      ht: 'Estati aplikasyon frankti ou chanje pou {status}. Louvri aplikasyon ou pou wè detay yo.',
      ar: 'تغيّرت حالة طلب الفرع الخاص بك إلى {status}. افتح طلبك لعرض التفاصيل.',
    },
  },
  franchise_territory_offered: {
    title: {
      en: 'A franchise territory was offered to you',
      fr: 'Un territoire de franchise vous a été proposé',
      es: 'Te ofrecieron un territorio de franquicia',
      ht: 'Yo ofri ou yon teritwa franchiz',
      ar: 'تم عرض إقليم امتياز عليك',
    },
    body: {
      en: 'A franchise territory was offered to you. Review the offer and accept or decline it from your application.',
      fr: 'Un territoire de franchise vous a été proposé. Examinez l’offre et acceptez-la ou refusez-la depuis votre demande.',
      es: 'Te ofrecieron un territorio de franquicia. Revisa la oferta y acéptala o recházala desde tu solicitud.',
      ht: 'Yo ofri ou yon teritwa franchiz. Gade òf la epi aksepte li oswa refize li nan aplikasyon ou.',
      ar: 'تم عرض إقليم امتياز عليك. راجع العرض واقبل أو ارفض من طلبك.',
    },
  },
  franchise_interview_proposed: {
    title: {
      en: 'A franchise interview was proposed',
      fr: 'Un entretien de franchise a été proposé',
      es: 'Se propuso una entrevista de franquicia',
      ht: 'Yo pwopoze yon entèvyou franchiz',
      ar: 'تم اقتراح مقابلة امتياز',
    },
    body: {
      en: 'An interview was proposed for {startsAt}. Book it from your application before the slot lapses.',
      fr: 'Un entretien a été proposé pour le {startsAt}. Réservez-le depuis votre demande avant que le créneau n’expire.',
      es: 'Se propuso una entrevista para el {startsAt}. Resérvala desde tu solicitud antes de que expire el horario.',
      ht: 'Yo pwopoze yon entèvyou pou {startsAt}. Rezève li nan aplikasyon ou anvan plas la fini.',
      ar: 'تم اقتراح مقابلة في {startsAt}. احجزها من طلبك قبل انتهاء الموعد.',
    },
  },
  franchise_document_reviewed: {
    title: {
      en: 'A franchise document was reviewed',
      fr: 'Un document de franchise a été examiné',
      es: 'Se revisó un documento de franquicia',
      ht: 'Yo revize yon dokiman franchiz',
      ar: 'تمت مراجعة مستند امتياز',
    },
    body: {
      en: 'Your document "{fileName}" was {decision}.{reasonPart}',
      fr: 'Votre document « {fileName} » a été {decision}.{reasonPart}',
      es: 'Tu documento «{fileName}» fue {decision}.{reasonPart}',
      ht: 'Dokiman ou «{fileName}» te {decision}.{reasonPart}',
      ar: 'تمت مراجعة مستندك «{fileName}» وكانت النتيجة {decision}.{reasonPart}',
    },
  },
  franchise_followup_replied: {
    title: {
      en: 'HQ replied to your franchise application',
      fr: 'HQ a répondu à votre demande de franchise',
      es: 'HQ respondió a tu solicitud de franquicia',
      ht: 'HQ reponn aplikasyon frankti ou',
      ar: 'ردّت HQ على طلب الفرع الخاص بك',
    },
    body: {
      en: 'HQ replied in the follow-up thread on your franchise application. Open it to read the reply.',
      fr: 'HQ a répondu dans le fil de suivi de votre demande de franchise. Ouvrez-le pour lire la réponse.',
      es: 'HQ respondió en el hilo de seguimiento de tu solicitud de franquicia. Ábrelo para leer la respuesta.',
      ht: 'HQ reponn nan fil swivi aplikasyon frankti ou. Louvri li pou li repons lan.',
      ar: 'ردّت HQ في سلسلة المتابعة لطلب الفرع الخاص بك. افتحها لقراءة الرد.',
    },
  },
  // G12-B5 (D-645): the six 626-650 transition notices — handoff decided,
  // access removed, exception escalated, remediation assigned, training
  // escalation resolved, ops appointment updated.
  franchise_handoff_decided: {
    title: {
      en: 'Your franchise handoff was decided',
      fr: 'Votre transfert de franchise a été décidé',
      es: 'Se decidió tu traspaso de franquicia',
      ht: 'Yo deside transfè franchiz ou',
      ar: 'تم البت في تسليم الفرع الخاص بك',
    },
    body: {
      en: 'Your franchise handoff was {decision}. Open your application to see the details.',
      fr: 'Votre transfert de franchise a été {decision}. Ouvrez votre demande pour voir les détails.',
      es: 'Tu traspaso de franquicia fue {decision}. Abre tu solicitud para ver los detalles.',
      ht: 'Transfè franchiz ou te {decision}. Louvri aplikasyon ou pou wè detay yo.',
      ar: 'تم {decision} تسليم الفرع الخاص بك. افتح طلبك لعرض التفاصيل.',
    },
  },
  franchise_territory_access_removed: {
    title: {
      en: 'Your franchise territory access was removed',
      fr: 'Votre accès au territoire de franchise a été retiré',
      es: 'Se retiró tu acceso al territorio de franquicia',
      ht: 'Yo retire aksè ou nan teritwa franchiz la',
      ar: 'تمت إزالة وصولك إلى إقليم الامتياز',
    },
    body: {
      en: 'Your access to a franchise territory was removed. Reason: {reason}',
      fr: 'Votre accès à un territoire de franchise a été retiré. Motif : {reason}',
      es: 'Se retiró tu acceso a un territorio de franquicia. Motivo: {reason}',
      ht: 'Yo retire aksè ou nan yon teritwa franchiz. Rezon: {reason}',
      ar: 'تمت إزالة وصولك إلى إقليم امتياز. السبب: {reason}',
    },
  },
  franchise_exception_escalated: {
    title: {
      en: 'A franchise exception was escalated',
      fr: 'Une exception de franchise a été transmise',
      es: 'Se escaló una excepción de franquicia',
      ht: 'Yo voye yon eksepsyon franchiz bay katye jeneral',
      ar: 'تم تصعيد استثناء امتياز',
    },
    body: {
      en: 'Exception #{ticketNumber} was escalated to headquarters. Open your application to follow it.',
      fr: 'L’exception nº {ticketNumber} a été transmise au siège. Ouvrez votre demande pour la suivre.',
      es: 'La excepción n.º {ticketNumber} se escaló a la sede. Abre tu solicitud para seguirla.',
      ht: 'Eksepsyon #{ticketNumber} te voye bay katye jeneral. Louvri aplikasyon ou pou swiv li.',
      ar: 'تم تصعيد الاستثناء رقم {ticketNumber} إلى المقر الرئيسي. افتح طلبك لمتابعته.',
    },
  },
  franchise_remediation_assigned: {
    title: {
      en: 'A franchise remediation was assigned to you',
      fr: 'Une correction de franchise vous a été assignée',
      es: 'Se te asignó una corrección de franquicia',
      ht: 'Yo ba ou yon koreksyon franchiz pou ou fè',
      ar: 'تم إسناد إجراء تصحيحي لك',
    },
    body: {
      en: 'You own the fix for exception #{ticketNumber}, due {dueDate}. Open your application to see it.',
      fr: 'La correction de l’exception nº {ticketNumber} vous appartient, pour le {dueDate}. Ouvrez votre demande pour la voir.',
      es: 'La corrección de la excepción n.º {ticketNumber} es tuya, vence el {dueDate}. Abre tu solicitud para verla.',
      ht: 'Koreksyon pou eksepsyon #{ticketNumber} la se pou ou, li dwe fèt anvan {dueDate}. Louvri aplikasyon ou pou wè li.',
      ar: 'أنت مسؤول عن إصلاح الاستثناء رقم {ticketNumber}، والموعد النهائي {dueDate}. افتح طلبك لعرضه.',
    },
  },
  franchise_training_escalation_resolved: {
    title: {
      en: 'Your franchise training escalation was resolved',
      fr: 'Votre escalade de formation a été résolue',
      es: 'Se resolvió tu escalada de formación',
      ht: 'Yo rezoud eskalasyon fòmasyon ou',
      ar: 'تم حل تصعيد التدريب الخاص بك',
    },
    body: {
      en: 'Your training escalation was resolved. Resolution: {resolution}',
      fr: 'Votre escalade de formation a été résolue. Résolution : {resolution}',
      es: 'Se resolvió tu escalada de formación. Resolución: {resolution}',
      ht: 'Yo rezoud eskalasyon fòmasyon ou. Rezolisyon: {resolution}',
      ar: 'تم حل تصعيد التدريب الخاص بك. الحل: {resolution}',
    },
  },
  franchise_ops_appointment_updated: {
    title: {
      en: 'Your operations appointment changed',
      fr: 'Votre rendez-vous d’exploitation a changé',
      es: 'Tu cita de operaciones cambió',
      ht: 'Randevou operasyon ou chanje',
      ar: 'تغيّر موعد العمليات الخاص بك',
    },
    body: {
      en: 'Your operations appointment was {transition}. It is scheduled for {startsAt}.',
      fr: 'Votre rendez-vous d’exploitation a été {transition}. Il est prévu pour le {startsAt}.',
      es: 'Tu cita de operaciones fue {transition}. Está programada para el {startsAt}.',
      ht: 'Randevou operasyon ou te {transition}. Li pwograme pou {startsAt}.',
      ar: 'تم {transition} موعد العمليات الخاص بك. وهو مجدول في {startsAt}.',
    },
  },
  // G12R-A2/B5: silent-transition notices.
  franchise_readiness_reviewed: {
    title: {
      en: 'Your franchise readiness review is done',
      fr: 'Votre revue de préparation de franchise est terminée',
      es: 'Tu revisión de preparación de franquicia terminó',
      ht: 'Revizyon preparasyon franchiz ou fini',
      ar: 'انتهت مراجعة جاهزية الامتياز',
    },
    body: {
      en: 'The readiness review outcome was {outcome}. Open your application to see the notes.',
      fr: 'Le résultat de la revue de préparation est {outcome}. Ouvrez votre demande pour voir les notes.',
      es: 'El resultado de la revisión de preparación fue {outcome}. Abre tu solicitud para ver las notas.',
      ht: 'Rezilta revizyon preparasyon an te {outcome}. Louvri aplikasyon ou pou wè nòt yo.',
      ar: 'كانت نتيجة مراجعة الجاهزية {outcome}. افتح طلبك لعرض الملاحظات.',
    },
  },
  franchise_training_assigned: {
    title: {
      en: 'Franchise training was assigned to you',
      fr: 'Une formation de franchise vous a été assignée',
      es: 'Se te asignó formación de franquicia',
      ht: 'Yo ba ou yon fòmasyon franchiz',
      ar: 'تم إسناد تدريب امتياز إليك',
    },
    body: {
      en: 'Training {moduleTitle} was assigned to you, due {dueDate}.',
      fr: 'La formation {moduleTitle} vous a été assignée, pour le {dueDate}.',
      es: 'Se te asignó la formación {moduleTitle}, vence el {dueDate}.',
      ht: 'Yo ba ou fòmasyon {moduleTitle}, li dwe fèt anvan {dueDate}.',
      ar: 'تم إسناد التدريب {moduleTitle} إليك، والموعد النهائي {dueDate}.',
    },
  },
  franchise_team_assigned: {
    title: {
      en: 'You were added to a franchise opening team',
      fr: 'Vous avez été ajouté à une équipe d’ouverture de franchise',
      es: 'Se te añadió a un equipo de apertura de franquicia',
      ht: 'Yo ajoute ou nan yon ekip ouvèti franchiz',
      ar: 'تمت إضافتك إلى فريق افتتاح امتياز',
    },
    body: {
      en: 'You were added to a franchise opening team. Open your application to see the territory.',
      fr: 'Vous avez été ajouté à une équipe d’ouverture de franchise. Ouvrez votre demande pour voir le territoire.',
      es: 'Se te añadió a un equipo de apertura de franquicia. Abre tu solicitud para ver el territorio.',
      ht: 'Yo ajoute ou nan yon ekip ouvèti franchiz. Louvri aplikasyon ou pou wè teritwa a.',
      ar: 'تمت إضافتك إلى فريق افتتاح امتياز. افتح طلبك لعرض المنطقة.',
    },
  },
  franchise_manager_assignment: {
    title: {
      en: 'Your franchise manager assignment changed',
      fr: 'Votre assignation de gestionnaire de franchise a changé',
      es: 'Tu asignación de gerente de franquicia cambió',
      ht: 'Asiyasyon manadjè franchiz ou chanje',
      ar: 'تغيّر إسناد مدير الامتياز الخاص بك',
    },
    body: {
      en: 'Your location manager assignment was {decision}.',
      fr: 'Votre assignation de gestionnaire de site a été {decision}.',
      es: 'Tu asignación de gerente de ubicación fue {decision}.',
      ht: 'Asiyasyon manadjè lokal ou te {decision}.',
      ar: 'تم {decision} إسناد مدير موقعك.',
    },
  },
  franchise_invitation_answered: {
    title: {
      en: 'A franchise territory invite was answered',
      fr: 'Une invitation de territoire de franchise a reçu une réponse',
      es: 'Se respondió una invitación de territorio de franquicia',
      ht: 'Yo reponn yon envitasyon teritwa franchiz',
      ar: 'تم الرد على دعوة منطقة امتياز',
    },
    body: {
      en: 'A territory invite was {decision}.',
      fr: 'Une invitation de territoire a été {decision}.',
      es: 'Una invitación de territorio fue {decision}.',
      ht: 'Yo te {decision} yon envitasyon teritwa.',
      ar: 'تم {decision} دعوة منطقة.',
    },
  },
  franchise_announcement_posted: {
    title: {
      en: 'A franchise announcement was posted',
      fr: 'Une annonce de franchise a été publiée',
      es: 'Se publicó un anuncio de franquicia',
      ht: 'Yo pibliye yon anons franchiz',
      ar: 'تم نشر إعلان امتياز',
    },
    body: {
      en: 'Headquarters posted: {title}. Open your territory page to read it.',
      fr: 'Le siège a publié : {title}. Ouvrez votre page de territoire pour le lire.',
      es: 'La sede publicó: {title}. Abre tu página de territorio para leerlo.',
      ht: 'Katye jeneral pibliye: {title}. Louvri paj teritwa ou pou li li.',
      ar: 'نشر المقر الرئيسي: {title}. افتح صفحة منطقتك لقراءته.',
    },
  },
  franchise_corrective_action_reviewed: {
    title: {
      en: 'Your franchise corrective action was reviewed',
      fr: 'Votre action corrective de franchise a été revue',
      es: 'Tu acción correctiva de franquicia fue revisada',
      ht: 'Yo revize aksyon korektif franchiz ou',
      ar: 'تمت مراجعة إجراءك التصحيحي للامتياز',
    },
    body: {
      en: 'Headquarters reviewed a corrective action: {decision}. Open your application to see it.',
      fr: 'Le siège a revu une action corrective : {decision}. Ouvrez votre demande pour la voir.',
      es: 'La sede revisó una acción correctiva: {decision}. Abre tu solicitud para verla.',
      ht: 'Katye jeneral revize yon aksyon korektif: {decision}. Louvri aplikasyon ou pou wè li.',
      ar: 'راجع المقر الرئيسي إجراءً تصحيحيًا: {decision}. افتح طلبك لعرضه.',
    },
  },
  franchise_candidate_decided: {
    title: {
      en: 'A franchise candidate location was decided',
      fr: 'Un emplacement candidat de franchise a été décidé',
      es: 'Se decidió una ubicación candidata de franquicia',
      ht: 'Yo deside yon lokal kandida franchiz',
      ar: 'تم البت في موقع مرشح للامتياز',
    },
    body: {
      en: 'A candidate location was {decision}.',
      fr: 'Un emplacement candidat a été {decision}.',
      es: 'Una ubicación candidata fue {decision}.',
      ht: 'Yo te {decision} yon lokal kandida.',
      ar: 'تم {decision} موقع مرشح.',
    },
  },
  franchise_location_added: {
    title: {
      en: 'A franchise location was added',
      fr: 'Un emplacement de franchise a été ajouté',
      es: 'Se agregó una ubicación de franquicia',
      ht: 'Yo ajoute yon lokal franchiz',
      ar: 'تمت إضافة موقع امتياز',
    },
    body: {
      en: 'Headquarters added a planned location: {location}.',
      fr: 'Le siège a ajouté un emplacement prévu : {location}.',
      es: 'La sede agregó una ubicación planificada: {location}.',
      ht: 'Katye jeneral ajoute yon lokal planifye: {location}.',
      ar: 'أضاف المقر الرئيسي موقعًا مخططًا: {location}.',
    },
  },
  franchise_candidate_promoted: {
    title: {
      en: 'A candidate location became a planned location',
      fr: 'Un emplacement candidat est devenu un emplacement prévu',
      es: 'Una ubicación candidata se convirtió en ubicación planificada',
      ht: 'Yon lokal kandida vin tounen yon lokal planifye',
      ar: 'أصبح موقع مرشح موقعًا مخططًا',
    },
    body: {
      en: 'Headquarters promoted the approved candidate {location} to a planned location.',
      fr: 'Le siège a promu le candidat approuvé {location} en emplacement prévu.',
      es: 'La sede promovió el candidato aprobado {location} a ubicación planificada.',
      ht: 'Katye jeneral pwomote kandida apwouve {location} an lokal planifye.',
      ar: 'رقّى المقر الرئيسي المرشح المعتمد {location} إلى موقع مخطط.',
    },
  },
  franchise_agreement_updated: {
    title: {
      en: 'Your franchise agreement terms were updated',
      fr: 'Les conditions de votre accord de franchise ont été mises à jour',
      es: 'Las condiciones de tu acuerdo de franquicia fueron actualizadas',
      ht: 'Yo mete kondisyon akò franchiz ou ajou',
      ar: 'تم تحديث شروط اتفاقية الامتياز الخاصة بك',
    },
    body: {
      en: 'Headquarters updated your franchise agreement terms. Open your application to review them.',
      fr: 'Le siège a mis à jour les conditions de votre accord de franchise. Ouvrez votre demande pour les consulter.',
      es: 'La sede actualizó las condiciones de tu acuerdo de franquicia. Abre tu solicitud para revisarlas.',
      ht: 'Katye jeneral mete kondisyon akò franchiz ou ajou. Louvri aplikasyon ou pou w revize yo.',
      ar: 'قام المقر الرئيسي بتحديث شروط اتفاقية الامتياز الخاصة بك. افتح طلبك لمراجعتها.',
    },
  },
  franchise_candidate_proposed: {
    title: {
      en: 'A franchise candidate location was proposed',
      fr: 'Un emplacement candidat de franchise a été proposé',
      es: 'Se propuso una ubicación candidata de franquicia',
      ht: 'Yo pwopoze yon lokal kandida franchiz',
      ar: 'تم اقتراح موقع مرشح للامتياز',
    },
    body: {
      en: 'A candidate location was proposed for review.',
      fr: 'Un emplacement candidat a été proposé pour revue.',
      es: 'Se propuso una ubicación candidata para revisión.',
      ht: 'Yo pwopoze yon lokal kandida pou revizyon.',
      ar: 'تم اقتراح موقع مرشح للمراجعة.',
    },
  },
  franchise_handoff_initiated: {
    title: {
      en: 'A franchise handoff was initiated',
      fr: 'Un transfert de franchise a été initié',
      es: 'Se inició un traspaso de franquicia',
      ht: 'Yo kòmanse yon transfè franchiz',
      ar: 'تم بدء تسليم امتياز',
    },
    body: {
      en: 'A franchise handoff naming you was initiated. Open it to accept or wait for headquarters review.',
      fr: 'Un transfert de franchise vous nommant a été initié. Ouvrez-le pour accepter ou attendre la revue du siège.',
      es: 'Se inició un traspaso de franquicia que te nombra. Ábrelo para aceptar o esperar la revisión de la sede.',
      ht: 'Yo kòmanse yon transfè franchiz ki nonmen ou. Louvri li pou aksepte oswa tann revizyon katye jeneral.',
      ar: 'تم بدء تسليم امتياز يسميك. افتحه للقبول أو انتظر مراجعة المقر الرئيسي.',
    },
  },
  franchise_handoff_cancelled: {
    title: {
      en: 'A franchise handoff was cancelled',
      fr: 'Un transfert de franchise a été annulé',
      es: 'Se canceló un traspaso de franquicia',
      ht: 'Yo anile yon transfè franchiz',
      ar: 'تم إلغاء تسليم امتياز',
    },
    body: {
      en: 'A pending franchise handoff was cancelled. Nothing has moved.',
      fr: 'Un transfert de franchise en attente a été annulé. Rien n’a bougé.',
      es: 'Se canceló un traspaso de franquicia pendiente. Nada se ha movido.',
      ht: 'Yo anile yon transfè franchiz ki t ap tann. Anyen pa deplase.',
      ar: 'تم إلغاء تسليم امتياز معلق. لم يتحرك شيء.',
    },
  },
  franchise_escalation_created: {
    title: {
      en: 'A franchise escalation was created',
      fr: 'Une escalade de franchise a été créée',
      es: 'Se creó una escalada de franquicia',
      ht: 'Yo kreye yon eskalasyon franchiz',
      ar: 'تم إنشاء تصعيد امتياز',
    },
    body: {
      en: 'A {kind} escalation was created and needs review.',
      fr: 'Une escalade {kind} a été créée et nécessite une revue.',
      es: 'Se creó una escalada {kind} y necesita revisión.',
      ht: 'Yo kreye yon eskalasyon {kind} epi li bezwen revizyon.',
      ar: 'تم إنشاء تصعيد {kind} ويحتاج إلى مراجعة.',
    },
  },
  // G-6/G-7: book-for-another invite, site-contact status link, and the
  // booker's notice that the recipient responded.
  booking_recipient_invite: {
    title: {
      en: 'Booking for You',
      fr: 'Réservation pour vous',
      es: 'Reserva para ti',
      ht: 'Rezèvasyon pou ou',
      ar: 'حجز لك',
    },
    body: {
      en: 'A booking was made for you. Review it and accept or decline.',
      fr: 'Une réservation a été faite pour vous. Examinez-la et acceptez ou refusez.',
      es: 'Se hizo una reserva para ti. Revísala y acepta o rechaza.',
      ht: 'Yo fè yon rezervasyon pou ou. Gade li epi aksepte oswa refize li.',
      ar: 'تم إجراء حجز لك. راجعه واقبل أو ارفض.',
    },
  },
  booking_site_contact_link: {
    title: {
      en: 'Booking Status Link',
      fr: 'Lien de suivi de réservation',
      es: 'Enlace de estado de reserva',
      ht: 'Lyen pou swiv rezervasyon an',
      ar: 'رابط حالة الحجز',
    },
    body: {
      en: 'You are the site contact for a booking. Follow the link for status and arrival time.',
      fr: 'Vous êtes le contact sur place pour une réservation. Suivez le lien pour le statut et l’heure d’arrivée.',
      es: 'Eres el contacto en el lugar de una reserva. Sigue el enlace para ver el estado y la hora de llegada.',
      ht: 'Ou se kontak sou plas pou yon rezervasyon. Swiv lyen an pou wè estati a ak lè yo pral rive.',
      ar: 'أنت جهة الاتصال في الموقع لحجز ما. اتبع الرابط لمعرفة الحالة ووقت الوصول.',
    },
  },
  booking_recipient_response: {
    title: {
      en: 'Recipient Responded',
      fr: 'Réponse du destinataire',
      es: 'El destinatario respondió',
      ht: 'Moun k ap resevwa a te reponn',
      ar: 'ردّ المستلم',
    },
    body: {
      en: 'The recipient responded to the booking.',
      fr: 'Le destinataire a répondu à la réservation.',
      es: 'El destinatario respondió a la reserva.',
      ht: 'Moun k ap resevwa a te reponn rezervasyon an.',
      ar: 'ردّ المستلم على الحجز.',
    },
  },
  // Group 3 (Recipient and sponsor): visit reminders, arrival, completion,
  // site actions, sponsorship, link renewal, contact removal, care notes.
  booking_visit_reminder: {
    title: {
      en: 'Visit Tomorrow',
      fr: 'Visite demain',
      es: 'Visita mañana',
      ht: 'Vizit demen',
      ar: 'زيارة غداً',
    },
    body: {
      en: 'Your visit is tomorrow. Review the time and site details.',
      fr: 'Votre visite a lieu demain. Vérifiez l’heure et les détails du lieu.',
      es: 'Tu visita es mañana. Revisa la hora y los detalles del lugar.',
      ht: 'Vizit ou a se demen. Verifye lè a ak detay kote a.',
      ar: 'زيارتك غداً. راجع الوقت وتفاصيل الموقع.',
    },
  },
  booking_visit_completed: {
    title: {
      en: 'Visit Complete',
      fr: 'Visite terminée',
      es: 'Visita completada',
      ht: 'Vizit la fini',
      ar: 'اكتملت الزيارة',
    },
    body: {
      en: 'The visit is complete.',
      fr: 'La visite est terminée.',
      es: 'La visita está completada.',
      ht: 'Vizit la fini.',
      ar: 'اكتملت الزيارة.',
    },
  },
  booking_provider_arrived: {
    title: {
      en: 'Provider Arrived',
      fr: 'Prestataire arrivé',
      es: 'El proveedor llegó',
      ht: 'Pwofesyonèl la rive',
      ar: 'وصل مقدم الخدمة',
    },
    body: {
      en: 'The provider has arrived for the visit.',
      fr: 'Le prestataire est arrivé pour la visite.',
      es: 'El proveedor llegó para la visita.',
      ht: 'Pwofesyonèl la rive pou vizit la.',
      ar: 'وصل مقدم الخدمة للزيارة.',
    },
  },
  booking_site_action: {
    title: {
      en: 'Visit Update',
      fr: 'Mise à jour de la visite',
      es: 'Actualización de la visita',
      ht: 'Mizajou vizit la',
      ar: 'تحديث الزيارة',
    },
    body: {
      en: 'There is an update on the visit.',
      fr: 'Il y a une mise à jour de la visite.',
      es: 'Hay una actualización de la visita.',
      ht: 'Gen yon mizajou sou vizit la.',
      ar: 'يوجد تحديث على الزيارة.',
    },
  },
  booking_sponsor_invite: {
    title: {
      en: 'Sponsor a Visit',
      fr: 'Parrainer une visite',
      es: 'Patrocina una visita',
      ht: 'Patwone yon vizit',
      ar: 'رعاية زيارة',
    },
    body: {
      en: 'You are invited to sponsor a visit. Review the amount and deadline.',
      fr: 'Vous êtes invité à parrainer une visite. Vérifiez le montant et la date limite.',
      es: 'Te invitaron a patrocinar una visita. Revisa el monto y la fecha límite.',
      ht: 'Yo envite ou pou patwone yon vizit. Verifye montan an ak dat limit la.',
      ar: 'أنت مدعو لرعاية زيارة. راجع المبلغ والموعد النهائي.',
    },
  },
  booking_sponsor_update: {
    title: {
      en: 'Sponsorship Update',
      fr: 'Mise à jour du parrainage',
      es: 'Actualización del patrocinio',
      ht: 'Mizajou patwonaj la',
      ar: 'تحديث الرعاية',
    },
    body: {
      en: 'There is an update on the sponsorship.',
      fr: 'Il y a une mise à jour du parrainage.',
      es: 'Hay una actualización del patrocinio.',
      ht: 'Gen yon mizajou sou patwonaj la.',
      ar: 'يوجد تحديث على الرعاية.',
    },
  },
  booking_link_renewal_requested: {
    title: {
      en: 'Link Renewal Requested',
      fr: 'Renouvellement de lien demandé',
      es: 'Renovación de enlace solicitada',
      ht: 'Yo mande pou renouvle lyen an',
      ar: 'طُلب تجديد الرابط',
    },
    body: {
      en: 'Someone asked to renew the visit status link.',
      fr: 'Quelqu’un a demandé le renouvellement du lien de suivi de visite.',
      es: 'Alguien pidió renovar el enlace de estado de la visita.',
      ht: 'Yon moun mande pou renouvle lyen pou swiv vizit la.',
      ar: 'طلب شخص ما تجديد رابط حالة الزيارة.',
    },
  },
  booking_contact_removed: {
    title: {
      en: 'Visit Access Removed',
      fr: 'Accès à la visite retiré',
      es: 'Acceso a la visita eliminado',
      ht: 'Yo retire aksè vizit ou',
      ar: 'تمت إزالة الوصول إلى الزيارة',
    },
    body: {
      en: 'Your access to the visit was removed by the booker.',
      fr: 'Votre accès à la visite a été retiré par le demandeur.',
      es: 'El solicitante eliminó tu acceso a la visita.',
      ht: 'Moun ki fè rezervasyon an retire aksè ou nan vizit la.',
      ar: 'أزال صاحب الحجز وصولك إلى الزيارة.',
    },
  },
  booking_care_instructions: {
    title: {
      en: 'Care Instructions',
      fr: 'Consignes d’entretien',
      es: 'Instrucciones de cuidado',
      ht: 'Enstriksyon pou swen',
      ar: 'تعليمات العناية',
    },
    body: {
      en: 'Care instructions were shared for the visit.',
      fr: 'Des consignes d’entretien ont été partagées pour la visite.',
      es: 'Se compartieron instrucciones de cuidado para la visita.',
      ht: 'Yo pataje enstriksyon pou swen pou vizit la.',
      ar: 'تمت مشاركة تعليمات العناية للزيارة.',
    },
  },
  // Group 2: household delegate invite, delegation updates, spending
  // requests, and visit updates (reminders, replacement, unavailability,
  // emergency fallback, document forwarding).
  household_delegate_invite: {
    title: {
      en: 'Household Delegate Invite',
      fr: 'Invitation de délégué du foyer',
      es: 'Invitación de delegado del hogar',
      ht: 'Envitasyon pou delege kay la',
      ar: 'دعوة مندوب الأسرة',
    },
    body: {
      en: 'You were invited to help manage a household. Review the scope and accept or decline.',
      fr: 'Vous êtes invité à aider à gérer un foyer. Examinez le périmètre puis acceptez ou refusez.',
      es: 'Te invitaron a ayudar a gestionar un hogar. Revisa el alcance y acepta o rechaza.',
      ht: 'Yo envite ou pou ede jere yon kay. Gade sa ou ka fè epi aksepte oswa refize.',
      ar: 'تمت دعوتك للمساعدة في إدارة أسرة. راجع النطاق واقبل أو ارفض.',
    },
  },
  household_delegation_update: {
    title: {
      en: 'Household Delegation Update',
      fr: 'Mise à jour de la délégation du foyer',
      es: 'Actualización de delegación del hogar',
      ht: 'Mizajou sou delegasyon kay la',
      ar: 'تحديث تفويض الأسرة',
    },
    body: {
      en: 'A household delegation changed. Open the household page for details.',
      fr: 'Une délégation du foyer a changé. Ouvrez la page du foyer pour plus de détails.',
      es: 'Una delegación del hogar cambió. Abre la página del hogar para ver los detalles.',
      ht: 'Yon delegasyon kay la chanje. Louvri paj kay la pou detay yo.',
      ar: 'تغيّر تفويض أسرة. افتح صفحة الأسرة للتفاصيل.',
    },
  },
  household_spending_request: {
    title: {
      en: 'Spending Approval Request',
      fr: 'Demande d’approbation de dépense',
      es: 'Solicitud de aprobación de gasto',
      ht: 'Demann apwobasyon pou depans',
      ar: 'طلب الموافقة على الإنفاق',
    },
    body: {
      en: 'A household spending request needs a decision.',
      fr: 'Une demande de dépense du foyer attend une décision.',
      es: 'Una solicitud de gasto del hogar necesita una decisión.',
      ht: 'Yon demann depans kay la bezwen yon desizyon.',
      ar: 'طلب إنفاق أسرة يحتاج إلى قرار.',
    },
  },
  household_visit_update: {
    title: {
      en: 'Household Visit Update',
      fr: 'Mise à jour de visite du foyer',
      es: 'Actualización de visita del hogar',
      ht: 'Mizajou sou vizit kay la',
      ar: 'تحديث زيارة الأسرة',
    },
    body: {
      en: 'Something changed about a household visit. Open the household page for details.',
      fr: 'Quelque chose a changé pour une visite du foyer. Ouvrez la page du foyer pour plus de détails.',
      es: 'Algo cambió en una visita del hogar. Abre la página del hogar para ver los detalles.',
      ht: 'Gen yon bagay ki chanje pou yon vizit kay la. Louvri paj kay la pou detay yo.',
      ar: 'تغيّر شيء ما بشأن زيارة أسرة. افتح صفحة الأسرة للتفاصيل.',
    },
  },
  booking_approved: {
    title: {
      en: 'Booking Approved',
      fr: 'Réservation approuvée',
      es: 'Reserva aprobada',
      ht: 'Rezèvasyon an apwouve',
      ar: 'تمت الموافقة على الحجز',
    },
    body: {
      en: 'Great news! Your booking for %{toolName} has been approved.',
      fr: 'Bonne nouvelle ! Votre réservation pour %{toolName} a été approuvée.',
      es: '¡Buenas noticias! Tu reserva para %{toolName} ha sido aprobada.',
      ht: 'Bon nouvèl! Yo apwouve rezèvasyon ou pou %{toolName}.',
      ar: 'خبر رائع! تمت الموافقة على حجزك لـ%{toolName}.',
    },
  },
  booking_declined: {
    title: {
      en: 'Booking Declined',
      fr: 'Réservation refusée',
      es: 'Reserva rechazada',
      ht: 'Rezèvasyon rejte',
      ar: 'تم رفض الحجز',
    },
    body: {
      en: 'Unfortunately, your booking request for %{toolName} has been declined.',
      fr: 'Malheureusement, votre demande de réservation pour %{toolName} a été refusée.',
      es: 'Desafortunadamente, tu solicitud de reserva para %{toolName} ha sido rechazada.',
      ht: 'Malerezman, demann rezèvasyon ou pou %{toolName} rejte.',
      ar: 'للأسف، تم رفض طلب حجزك لـ%{toolName}.',
    },
  },
  // G-37: the provider changed on an accepted booking. The deposit and
  // appointment are unchanged; only the provider moves.
  booking_transferred: {
    title: {
      en: 'Booking Transferred',
      fr: 'Réservation transférée',
      es: 'Reserva transferida',
      ht: 'Rezèvasyon an transfere',
      ar: 'تم تحويل الحجز',
    },
    body: {
      en: 'Your booking has been transferred to another provider.',
      fr: 'Votre réservation a été transférée à un autre prestataire.',
      es: 'Tu reserva ha sido transferida a otro proveedor.',
      ht: 'Yo transfere rezèvasyon ou a yon lòt prestatè.',
      ar: 'تم تحويل حجزك إلى مزود آخر.',
    },
  },
  booking_dispatched: {
    title: {
      en: 'Booking Assigned to You',
      fr: 'Réservation assignée',
      es: 'Reserva asignada a ti',
      ht: 'Yo asiyen yon rezèvasyon ba ou',
      ar: 'تم إسناد حجز إليك',
    },
    body: {
      en: 'A booking has been assigned to you. Confirm it to add it to your calendar.',
      fr: 'Une réservation vous a été assignée. Confirmez-la pour l’ajouter à votre calendrier.',
      es: 'Se te asignó una reserva. Confírmala para añadirla a tu calendario.',
      ht: 'Yo asiyen yon rezèvasyon ba ou. Konfime li pou ajoute li nan kalandriye ou.',
      ar: 'تم إسناد حجز إليك. أكّده لإضافته إلى تقويمك.',
    },
  },
  // G5-R3 (slice B, D-1837): a dispatched booking was returned to the queue.
  booking_dispatch_returned: {
    title: {
      en: 'A dispatched booking returned to the queue',
      fr: 'Une réservation dispatchée est revenue dans la file',
      es: 'Una reserva asignada volvió a la cola',
      ht: 'Yon rezèvasyon yo te asiyen retounen nan fil la',
      ar: 'عاد حجز موزَّع إلى قائمة الانتظار',
    },
    body: {
      en: 'A team member could not take a dispatched booking. It is pending again. Assign it to someone else.',
      fr: 'Un membre de l’équipe n’a pas pu prendre une réservation dispatchée. Elle est de nouveau en attente. Assignez-la à quelqu’un d’autre.',
      es: 'Un miembro del equipo no pudo tomar una reserva asignada. Vuelve a estar pendiente: asígnala a otra persona.',
      ht: 'Yon manm ekip pa t ka pran yon rezèvasyon yo te asiyen. Li an atant ankò. Bay yon lòt moun li.',
      ar: 'تعذّر على أحد أعضاء الفريق تولي حجز موزَّع. عاد إلى الانتظار. أسنده إلى شخص آخر.',
    },
  },
  vortex_approval_requested: {
    title: {
      en: 'Approval needed',
      fr: 'Approbation requise',
      es: 'Se necesita aprobación',
      ht: 'Apwobasyon nesesè',
      ar: 'مطلوب الموافقة',
    },
    body: {
      en: 'Someone redeemed an access code and is waiting for your approval.',
      fr: "Quelqu'un a utilisé un code d'accès et attend votre approbation.",
      es: 'Alguien canjeó un código de acceso y está esperando tu aprobación.',
      ht: 'Yon moun itilize yon kòd aksè epi l ap tann apwobasyon ou.',
      ar: 'شخص ما استخدم رمز وصول وينتظر موافقتك.',
    },
  },
  vortex_member_joined: {
    title: {
      en: 'New team member',
      fr: "Nouveau membre de l'équipe",
      es: 'Nuevo miembro del equipo',
      ht: 'Nouvo manm ekip',
      ar: 'عضو جديد في الفريق',
    },
    body: {
      en: 'A new member joined your business via an access code.',
      fr: "Un nouveau membre a rejoint votre entreprise grâce à un code d'accès.",
      es: 'Un nuevo miembro se unió a tu negocio con un código de acceso.',
      ht: 'Yon nouvo manm rantre nan biznis ou ak yon kòd aksè.',
      ar: 'انضم عضو جديد إلى نشاطك التجاري عبر رمز وصول.',
    },
  },
  vortex_membership_approved: {
    title: {
      en: 'You were approved',
      fr: 'Votre demande a été approuvée',
      es: 'Tu solicitud fue aprobada',
      ht: 'Yo apwouve ou',
      ar: 'تمت الموافقة عليك',
    },
    body: {
      en: 'Your request to join the business was approved.',
      fr: "Votre demande pour rejoindre l'entreprise a été approuvée.",
      es: 'Se aprobó tu solicitud para unirte al negocio.',
      ht: 'Yo apwouve demann ou pou rantre nan biznis la.',
      ar: 'تمت الموافقة على طلبك للانضمام إلى النشاط التجاري.',
    },
  },
  vortex_membership_denied: {
    title: {
      en: 'Request denied',
      fr: 'Demande refusée',
      es: 'Solicitud rechazada',
      ht: 'Demann rejte',
      ar: 'تم رفض الطلب',
    },
    body: {
      en: 'Your request to join the business was not approved.',
      fr: "Votre demande pour rejoindre l'entreprise n'a pas été approuvée.",
      es: 'Tu solicitud para unirte al negocio no fue aprobada.',
      ht: 'Yo pa apwouve demann ou pou rantre nan biznis la.',
      ar: 'لم تتم الموافقة على طلبك للانضمام إلى النشاط التجاري.',
    },
  },
  vortex_membership_removed: {
    title: {
      en: 'Removed from team',
      fr: "Retiré de l'équipe",
      es: 'Eliminado del equipo',
      ht: 'Yo retire ou nan ekip la',
      ar: 'تمت إزالتك من الفريق',
    },
    body: {
      en: 'You were removed from the business team.',
      fr: "Vous avez été retiré de l'équipe de l'entreprise.",
      es: 'Fuiste eliminado del equipo del negocio.',
      ht: 'Yo retire ou nan ekip biznis la.',
      ar: 'تمت إزالتك من فريق النشاط التجاري.',
    },
  },
  booking_cancelled: {
    title: {
      en: 'Booking Cancelled',
      fr: 'Réservation annulée',
      es: 'Reserva cancelada',
      ht: 'Rezèvasyon anile',
      ar: 'تم إلغاء الحجز',
    },
    body: {
      en: 'This booking request has been cancelled.',
      fr: 'Cette demande de réservation a été annulée.',
      es: 'Esta solicitud de reserva ha sido cancelada.',
      ht: 'Demann rezèvasyon sa a anile.',
      ar: 'تم إلغاء طلب الحجز هذا.',
    },
  },
  booking_auto_completed: {
    title: {
      en: 'Booking Completed',
      fr: 'Réservation terminée',
      es: 'Reserva completada',
      ht: 'Rezèvasyon an fini',
      ar: 'اكتمل الحجز',
    },
    body: {
      en: 'The visit was completed.',
      fr: 'La visite est terminée.',
      es: 'La visita se completó.',
      ht: 'Vizit la fini.',
      ar: 'اكتملت الزيارة.',
    },
  },
  // R9 (D-734): the 6 booking auto-notice types were sent with a caller
  // body but no template and no title, so the notices were lost on the
  // NOT NULL title insert. The caller body appends after these template
  // bodies (notificationService joins them), so the templates stay
  // generic and carry no placeholders.
  booking_auto_posted: {
    title: {
      en: 'Booking posted for bids',
      fr: 'Réservation publiée pour offres',
      es: 'Reserva publicada para ofertas',
      ht: 'Rezèvasyon pibliye pou òf',
      ar: 'تم نشر الحجز للعروض',
    },
    body: {
      en: 'Your booking is now open for bids.',
      fr: 'Votre réservation est maintenant ouverte aux offres.',
      es: 'Tu reserva ahora está abierta a ofertas.',
      ht: 'Rezèvasyon ou an louvri pou òf kounye a.',
      ar: 'حجزك مفتوح الآن للعروض.',
    },
  },
  booking_counter_proposed: {
    title: {
      en: 'Counter-proposal received',
      fr: 'Contre-proposition reçue',
      es: 'Contrapropuesta recibida',
      ht: 'Kont-pwopozisyon resevwa',
      ar: 'تم استلام اقتراح بديل',
    },
    body: {
      en: 'Your helper proposed a different time for your booking.',
      fr: 'Votre assistant a proposé un autre horaire pour votre réservation.',
      es: 'Tu ayudante propuso otra hora para tu reserva.',
      ht: 'Asistan ou pwopoze yon lòt lè pou rezèvasyon ou.',
      ar: 'اقترح مساعدك وقتًا آخر لحجزك.',
    },
  },
  booking_counter_accepted: {
    title: {
      en: 'Counter-proposal accepted',
      fr: 'Contre-proposition acceptée',
      es: 'Contrapropuesta aceptada',
      ht: 'Kont-pwopozisyon aksepte',
      ar: 'تم قبول الاقتراح البديل',
    },
    body: {
      en: 'Your helper accepted the counter-proposal.',
      fr: 'Votre assistant a accepté la contre-proposition.',
      es: 'Tu ayudante aceptó la contrapropuesta.',
      ht: 'Asistan ou aksepte kont-pwopozisyon an.',
      ar: 'قبل مساعدك الاقتراح البديل.',
    },
  },
  booking_counter_declined: {
    title: {
      en: 'Counter-proposal declined',
      fr: 'Contre-proposition refusée',
      es: 'Contrapropuesta rechazada',
      ht: 'Kont-pwopozisyon refize',
      ar: 'تم رفض الاقتراح البديل',
    },
    body: {
      en: 'Your helper declined the counter-proposal.',
      fr: 'Votre assistant a refusé la contre-proposition.',
      es: 'Tu ayudante rechazó la contrapropuesta.',
      ht: 'Asistan ou refize kont-pwopozisyon an.',
      ar: 'رفض مساعدك الاقتراح البديل.',
    },
  },
  booking_expired: {
    title: {
      en: 'Booking expired',
      fr: 'Réservation expirée',
      es: 'Reserva vencida',
      ht: 'Rezèvasyon ekspire',
      ar: 'انتهت صلاحية الحجز',
    },
    body: {
      en: 'A booking request expired without a response.',
      fr: 'Une demande de réservation a expiré sans réponse.',
      es: 'Una solicitud de reserva venció sin respuesta.',
      ht: 'Yon demann rezèvasyon ekspire san okenn repons.',
      ar: 'انتهت صلاحية طلب حجز دون رد.',
    },
  },
  recurring_booking_new: {
    title: {
      en: 'New recurring booking',
      fr: 'Nouvelle réservation récurrente',
      es: 'Nueva reserva recurrente',
      ht: 'Nouvo rezèvasyon ki repete',
      ar: 'حجز متكرر جديد',
    },
    body: {
      en: 'A new recurring booking was created for you.',
      fr: 'Une nouvelle réservation récurrente a été créée pour vous.',
      es: 'Se creó una nueva reserva recurrente para ti.',
      ht: 'Yo kreye yon nouvo rezèvasyon ki repete pou ou.',
      ar: 'تم إنشاء حجز متكرر جديد لك.',
    },
  },
  booking_auto_released: {
    title: {
      en: 'Booking Auto Released',
      fr: 'Réservation libérée automatiquement',
      es: 'Reserva liberada automáticamente',
      ht: 'Rezèvasyon lage otomatikman',
      ar: 'تم تحرير الحجز تلقائيًا',
    },
    body: {
      en: 'A booking request has expired or auto-released.',
      fr: 'Une demande de réservation a expiré ou a été libérée automatiquement.',
      es: 'Una solicitud de reserva ha expirado o se ha liberado automáticamente.',
      ht: 'Yon demann rezèvasyon ekspire oswa li te lage otomatikman.',
      ar: 'لقد انتهت صلاحية طلب حجز أو تم تحريره تلقائيًا.',
    },
  },
  consulting_session_scheduled: {
    title: {
      en: 'New consulting session scheduled',
      fr: 'Nouvelle séance de consultation planifiée',
      es: 'Nueva sesión de consultoría programada',
      ht: 'Nouvo sesyon konsiltasyon pwograme',
      ar: 'تمت جدولة جلسة استشارية جديدة',
    },
    body: {
      en: 'A client scheduled a consulting session with you. Open your contractor dashboard to see the details and prepare.',
      fr: 'Un client a planifié une séance de consultation avec vous. Ouvrez votre tableau de bord pour voir les détails et vous préparer.',
      es: 'Un cliente programó una sesión de consultoría contigo. Abre tu panel para ver los detalles y prepararte.',
      ht: 'Yon kliyan pwograme yon sesyon konsiltasyon avè ou. Louvri tablodbò ou pou wè detay yo epi prepare ou.',
      ar: 'جدول عميل جلسة استشارية معك. افتح لوحة التحكم لعرض التفاصيل والاستعداد.',
    },
  },
  // S-C2 (D-730): the 9 consulting proposal/session types were sent
  // with no template and no title, so the notices were lost on the
  // NOT NULL title insert. Copy is static: the send sites pass ids
  // only (no render params), so there is nothing to interpolate.
  consulting_proposal_sent: {
    title: {
      en: 'Proposal sent',
      fr: 'Proposition envoyée',
      es: 'Propuesta enviada',
      ht: 'Pwopozisyon voye',
      ar: 'تم إرسال الاقتراح',
    },
    body: {
      en: 'A consulting proposal was sent. Open the portal to review it.',
      fr: 'Une proposition de consultation a été envoyée. Ouvrez le portail pour la relire.',
      es: 'Se envió una propuesta de consultoría. Abre el portal para revisarla.',
      ht: 'Yo voye yon pwopozisyon konsiltasyon. Louvri pòtay la pou w revize l.',
      ar: 'تم إرسال اقتراح استشاري. افتح البوابة لمراجعته.',
    },
  },
  consulting_proposal_approved: {
    title: {
      en: 'Proposal approved',
      fr: 'Proposition approuvée',
      es: 'Propuesta aprobada',
      ht: 'Pwopozisyon apwouve',
      ar: 'تمت الموافقة على الاقتراح',
    },
    body: {
      en: 'Your consulting proposal was approved.',
      fr: 'Votre proposition de consultation a été approuvée.',
      es: 'Tu propuesta de consultoría fue aprobada.',
      ht: 'Pwopozisyon konsiltasyon ou an apwouve.',
      ar: 'تمت الموافقة على اقتراحك الاستشاري.',
    },
  },
  consulting_proposal_rejected: {
    title: {
      en: 'Proposal declined',
      fr: 'Proposition refusée',
      es: 'Propuesta rechazada',
      ht: 'Pwopozisyon refize',
      ar: 'تم رفض الاقتراح',
    },
    body: {
      en: 'Your consulting proposal was declined.',
      fr: 'Votre proposition de consultation a été refusée.',
      es: 'Tu propuesta de consultoría fue rechazada.',
      ht: 'Pwopozisyon konsiltasyon ou an refize.',
      ar: 'تم رفض اقتراحك الاستشاري.',
    },
  },
  consulting_proposal_withdrawn: {
    title: {
      en: 'Proposal withdrawn',
      fr: 'Proposition retirée',
      es: 'Propuesta retirada',
      ht: 'Pwopozisyon retire',
      ar: 'تم سحب الاقتراح',
    },
    body: {
      en: 'A consulting proposal was withdrawn.',
      fr: 'Une proposition de consultation a été retirée.',
      es: 'Se retiró una propuesta de consultoría.',
      ht: 'Yo retire yon pwopozisyon konsiltasyon.',
      ar: 'تم سحب اقتراح استشاري.',
    },
  },
  // Dec 6 Group 10 audit cycle (G10-19, G10-A2): profile approval and
  // below-floor cut decisions told to the consultant.
  consultant_profile_approved: {
    title: {
      en: 'Consultant profile approved',
      fr: 'Profil de consultant approuvé',
      es: 'Perfil de consultor aprobado',
      ht: 'Pwofil konsiltan apwouve',
      ar: 'تمت الموافقة على ملف المستشار',
    },
    body: {
      en: 'Your consultant profile was approved. You can now be matched to paying referrals.',
      fr: 'Votre profil de consultant a été approuvé. Vous pouvez désormais être mis en relation avec des missions rémunérées.',
      es: 'Tu perfil de consultor fue aprobado. Ahora puedes ser asignado a encargos remunerados.',
      ht: 'Pwofil konsiltan ou an apwouve. Kounye a ou ka resevwa misyon peye.',
      ar: 'تمت الموافقة على ملفك كمستشار. يمكنك الآن أن تُطابَق مع مهام مدفوعة.',
    },
  },
  consultant_profile_declined: {
    title: {
      en: 'Consultant profile declined',
      fr: 'Profil de consultant refusé',
      es: 'Perfil de consultor rechazado',
      ht: 'Pwofil konsiltan refize',
      ar: 'تم رفض ملف المستشار',
    },
    body: {
      en: 'Your consultant profile was declined. Open your dashboard to read the note and update your profile.',
      fr: 'Votre profil de consultant a été refusé. Ouvrez votre tableau de bord pour lire la note et mettre à jour votre profil.',
      es: 'Tu perfil de consultor fue rechazado. Abre tu panel para leer la nota y actualizar tu perfil.',
      ht: 'Pwofil konsiltan ou an refize. Louvri tablodbò ou pou li nòt la epi mete pwofil ou ajou.',
      ar: 'تم رفض ملفك كمستشار. افتح لوحة التحكم لقراءة الملاحظة وتحديث ملفك.',
    },
  },
  consultant_cut_approved: {
    title: {
      en: 'Cut request approved',
      fr: 'Demande de commission approuvée',
      es: 'Solicitud de comisión aprobada',
      ht: 'Demann komisyon apwouve',
      ar: 'تمت الموافقة على طلب العمولة',
    },
    body: {
      en: 'Your below-floor cut request was approved. The new cut applies to your future referrals.',
      fr: 'Votre demande de commission sous le plancher a été approuvée. La nouvelle commission s’applique à vos prochaines missions.',
      es: 'Tu solicitud de comisión por debajo del mínimo fue aprobada. La nueva comisión se aplica a tus próximos encargos.',
      ht: 'Demann komisyon ou anba planche a apwouve. Nouvo komisyon an ap aplike nan pwochen misyon ou yo.',
      ar: 'تمت الموافقة على طلب العمولة دون الحد الأدنى. تسري العمولة الجديدة على مهامك المقبلة.',
    },
  },
  consultant_cut_denied: {
    title: {
      en: 'Cut request denied',
      fr: 'Demande de commission refusée',
      es: 'Solicitud de comisión rechazada',
      ht: 'Demann komisyon refize',
      ar: 'تم رفض طلب العمولة',
    },
    body: {
      en: 'Your below-floor cut request was denied. Your current cut stays in place; open your dashboard to read the note.',
      fr: 'Votre demande de commission sous le plancher a été refusée. Votre commission actuelle reste en place ; ouvrez votre tableau de bord pour lire la note.',
      es: 'Tu solicitud de comisión por debajo del mínimo fue rechazada. Tu comisión actual se mantiene; abre tu panel para leer la nota.',
      ht: 'Demann komisyon ou anba planche a refize. Komisyon ou gen kounye a rete an plas; louvri tablodbò ou pou li nòt la.',
      ar: 'تم رفض طلب العمولة دون الحد الأدنى. تبقى عمولتك الحالية كما هي؛ افتح لوحة التحكم لقراءة الملاحظة.',
    },
  },
  consulting_session_reschedule_proposed: {
    title: {
      en: 'Session reschedule proposed',
      fr: 'Report proposé',
      es: 'Reprogramación propuesta',
      ht: 'Nouvo lè pwopoze',
      ar: 'تم اقتراح موعد جديد',
    },
    body: {
      en: 'A new time was proposed for your consulting session. Open the portal to review it.',
      fr: 'Un nouvel horaire a été proposé pour votre séance de consultation. Ouvrez le portail pour le relire.',
      es: 'Se propuso una nueva hora para tu sesión de consultoría. Abre el portal para revisarla.',
      ht: 'Yo pwopoze yon nouvo lè pou sesyon konsiltasyon ou. Louvri pòtay la pou w revize l.',
      ar: 'تم اقتراح موعد جديد لجلسة الاستشارة الخاصة بك. افتح البوابة لمراجعته.',
    },
  },
  consulting_session_reschedule_accepted: {
    title: {
      en: 'Reschedule accepted',
      fr: 'Report accepté',
      es: 'Reprogramación aceptada',
      ht: 'Nouvo lè a aksepte',
      ar: 'تم قبول الموعد الجديد',
    },
    body: {
      en: 'The proposed time for your consulting session was accepted.',
      fr: 'L’horaire proposé pour votre séance de consultation a été accepté.',
      es: 'Se aceptó la hora propuesta para tu sesión de consultoría.',
      ht: 'Yo aksepte nouvo lè yo te pwopoze pou sesyon konsiltasyon ou.',
      ar: 'تم قبول الموعد المقترح لجلسة الاستشارة الخاصة بك.',
    },
  },
  consulting_session_reschedule_declined: {
    title: {
      en: 'Reschedule declined',
      fr: 'Report refusé',
      es: 'Reprogramación rechazada',
      ht: 'Nouvo lè a refize',
      ar: 'تم رفض الموعد الجديد',
    },
    body: {
      en: 'The proposed time for your consulting session was declined.',
      fr: 'L’horaire proposé pour votre séance de consultation a été refusé.',
      es: 'Se rechazó la hora propuesta para tu sesión de consultoría.',
      ht: 'Yo refize nouvo lè yo te pwopoze pou sesyon konsiltasyon ou.',
      ar: 'تم رفض الموعد المقترح لجلسة الاستشارة الخاصة بك.',
    },
  },
  consulting_session_cancelled: {
    title: {
      en: 'Session cancelled',
      fr: 'Séance annulée',
      es: 'Sesión cancelada',
      ht: 'Sesyon anile',
      ar: 'تم إلغاء الجلسة',
    },
    body: {
      en: 'A consulting session was cancelled.',
      fr: 'Une séance de consultation a été annulée.',
      es: 'Se canceló una sesión de consultoría.',
      ht: 'Yo anile yon sesyon konsiltasyon.',
      ar: 'تم إلغاء جلسة استشارية.',
    },
  },
  consulting_session_attendance_confirmed: {
    title: {
      en: 'Attendance confirmed',
      fr: 'Présence confirmée',
      es: 'Asistencia confirmada',
      ht: 'Prezans konfime',
      ar: 'تم تأكيد الحضور',
    },
    body: {
      en: 'Attendance for a consulting session was confirmed.',
      fr: 'La présence à une séance de consultation a été confirmée.',
      es: 'Se confirmó la asistencia a una sesión de consultoría.',
      ht: 'Yo konfime prezans pou yon sesyon konsiltasyon.',
      ar: 'تم تأكيد الحضور لجلسة استشارية.',
    },
  },
  // S-D2 (D-731): the 15 shared-notifyUser types arrived title-only
  // with an empty body and no link (the helper passed `message` and
  // `metadata`, which sendNotification drops). Templates give them
  // localized copy; the helper now forwards the caller's body/data and
  // an action URL, so the specific message still appends after the
  // template body.
  consulting_change_requested: {
    title: {
      en: 'Change requested',
      fr: 'Modification demandée',
      es: 'Cambio solicitado',
      ht: 'Chanjman mande',
      ar: 'تم طلب تغيير',
    },
    body: {
      en: 'A change was requested on your consulting engagement.',
      fr: 'Une modification a été demandée sur votre mission de consultation.',
      es: 'Se solicitó un cambio en tu encargo de consultoría.',
      ht: 'Yo mande yon chanjman sou angajman konsiltasyon ou.',
      ar: 'تم طلب تغيير على مهمتك الاستشارية.',
    },
  },
  consulting_change_approved: {
    title: {
      en: 'Change approved',
      fr: 'Modification approuvée',
      es: 'Cambio aprobado',
      ht: 'Chanjman apwouve',
      ar: 'تمت الموافقة على التغيير',
    },
    body: {
      en: 'Your change request was approved.',
      fr: 'Votre demande de modification a été approuvée.',
      es: 'Tu solicitud de cambio fue aprobada.',
      ht: 'Yo apwouve demann chanjman ou.',
      ar: 'تمت الموافقة على طلب التغيير الخاص بك.',
    },
  },
  consulting_change_rejected: {
    title: {
      en: 'Change declined',
      fr: 'Modification refusée',
      es: 'Cambio rechazado',
      ht: 'Chanjman refize',
      ar: 'تم رفض التغيير',
    },
    body: {
      en: 'Your change request was declined.',
      fr: 'Votre demande de modification a été refusée.',
      es: 'Tu solicitud de cambio fue rechazada.',
      ht: 'Yo refize demann chanjman ou.',
      ar: 'تم رفض طلب التغيير الخاص بك.',
    },
  },
  consulting_engagement_paused: {
    title: {
      en: 'Engagement paused',
      fr: 'Mission en pause',
      es: 'Encargo en pausa',
      ht: 'Angajman an poz',
      ar: 'تم إيقاف المهمة مؤقتًا',
    },
    body: {
      en: 'Your consulting engagement was paused.',
      fr: 'Votre mission de consultation a été mise en pause.',
      es: 'Tu encargo de consultoría quedó en pausa.',
      ht: 'Angajman konsiltasyon ou an poz.',
      ar: 'تم إيقاف مهمتك الاستشارية مؤقتًا.',
    },
  },
  consulting_engagement_resumed: {
    title: {
      en: 'Engagement resumed',
      fr: 'Mission reprise',
      es: 'Encargo reanudado',
      ht: 'Angajman an rekòmanse',
      ar: 'تم استئناف المهمة',
    },
    body: {
      en: 'Your consulting engagement resumed.',
      fr: 'Votre mission de consultation a repris.',
      es: 'Tu encargo de consultoría se reanudó.',
      ht: 'Angajman konsiltasyon ou an rekòmanse.',
      ar: 'تم استئناف مهمتك الاستشارية.',
    },
  },
  consulting_closeout_confirmed: {
    title: {
      en: 'Closeout confirmed',
      fr: 'Clôture confirmée',
      es: 'Cierre confirmado',
      ht: 'Fèmti konfime',
      ar: 'تم تأكيد الإغلاق',
    },
    body: {
      en: 'A closeout was confirmed on your consulting engagement.',
      fr: 'Une clôture a été confirmée sur votre mission de consultation.',
      es: 'Se confirmó un cierre en tu encargo de consultoría.',
      ht: 'Yo konfime yon fèmti sou angajman konsiltasyon ou.',
      ar: 'تم تأكيد إغلاق على مهمتك الاستشارية.',
    },
  },
  consulting_follow_up_scheduled: {
    title: {
      en: 'Follow-up scheduled',
      fr: 'Suivi planifié',
      es: 'Seguimiento programado',
      ht: 'Swivi pwograme',
      ar: 'تمت جدولة متابعة',
    },
    body: {
      en: 'A follow-up was scheduled on your consulting engagement.',
      fr: 'Un suivi a été planifié sur votre mission de consultation.',
      es: 'Se programó un seguimiento en tu encargo de consultoría.',
      ht: 'Yo pwograme yon swivi sou angajman konsiltasyon ou.',
      ar: 'تمت جدولة متابعة على مهمتك الاستشارية.',
    },
  },
  consulting_feedback_requested: {
    title: {
      en: 'Feedback requested',
      fr: 'Avis demandé',
      es: 'Opinión solicitada',
      ht: 'Opinyon mande',
      ar: 'تم طلب ملاحظات',
    },
    body: {
      en: 'Your consultant requested your feedback on the engagement.',
      fr: 'Votre consultant a demandé votre avis sur la mission.',
      es: 'Tu consultor solicitó tu opinión sobre el encargo.',
      ht: 'Konsiltan ou mande opinyon ou sou angajman an.',
      ar: 'طلب مستشارك ملاحظاتك حول المهمة.',
    },
  },
  consulting_engagement_archived: {
    title: {
      en: 'Engagement archived',
      fr: 'Mission archivée',
      es: 'Encargo archivado',
      ht: 'Angajman achive',
      ar: 'تمت أرشفة المهمة',
    },
    body: {
      en: 'Your consulting engagement was archived.',
      fr: 'Votre mission de consultation a été archivée.',
      es: 'Tu encargo de consultoría fue archivado.',
      ht: 'Angajman konsiltasyon ou an achive.',
      ar: 'تمت أرشفة مهمتك الاستشارية.',
    },
  },
  consulting_participant_added: {
    title: {
      en: 'Added to an engagement',
      fr: 'Ajouté(e) à une mission',
      es: 'Añadido a un encargo',
      ht: 'Yo ajoute ou nan yon angajman',
      ar: 'تمت إضافتك إلى مهمة',
    },
    body: {
      en: 'You were added to a consulting engagement.',
      fr: 'Vous avez été ajouté(e) à une mission de consultation.',
      es: 'Te añadieron a un encargo de consultoría.',
      ht: 'Yo ajoute ou nan yon angajman konsiltasyon.',
      ar: 'تمت إضافتك إلى مهمة استشارية.',
    },
  },
  consulting_confidentiality_acknowledged: {
    title: {
      en: 'Confidentiality acknowledged',
      fr: 'Confidentialité reconnue',
      es: 'Confidencialidad reconocida',
      ht: 'Konfidansyalite rekonèt',
      ar: 'تم الإقرار بالسرية',
    },
    body: {
      en: 'Confidentiality was acknowledged on your consulting engagement.',
      fr: 'La confidentialité a été reconnue sur votre mission de consultation.',
      es: 'Se reconoció la confidencialidad en tu encargo de consultoría.',
      ht: 'Yo rekonèt konfidansyalite sou angajman konsiltasyon ou.',
      ar: 'تم الإقرار بالسرية على مهمتك الاستشارية.',
    },
  },
  consulting_engagement_started: {
    title: {
      en: 'Engagement started',
      fr: 'Mission démarrée',
      es: 'Encargo iniciado',
      ht: 'Angajman an kòmanse',
      ar: 'بدأت المهمة',
    },
    body: {
      en: 'Work started on your consulting engagement.',
      fr: 'Le travail a démarré sur votre mission de consultation.',
      es: 'Comenzó el trabajo en tu encargo de consultoría.',
      ht: 'Travay la kòmanse sou angajman konsiltasyon ou.',
      ar: 'بدأ العمل على مهمتك الاستشارية.',
    },
  },
  consulting_draft_delivered: {
    title: {
      en: 'Draft delivered',
      fr: 'Brouillon livré',
      es: 'Borrador entregado',
      ht: 'Bouyon delivre',
      ar: 'تم تسليم مسودة',
    },
    body: {
      en: 'A draft was delivered on your consulting engagement.',
      fr: 'Un brouillon a été livré sur votre mission de consultation.',
      es: 'Se entregó un borrador en tu encargo de consultoría.',
      ht: 'Yo delivre yon bouyon sou angajman konsiltasyon ou.',
      ar: 'تم تسليم مسودة على مهمتك الاستشارية.',
    },
  },
  consulting_deliverable_feedback: {
    title: {
      en: 'Feedback left',
      fr: 'Avis reçu',
      es: 'Opinión recibida',
      ht: 'Opinyon resevwa',
      ar: 'تم تلقي ملاحظات',
    },
    body: {
      en: 'Feedback was left on your delivered work.',
      fr: 'Un avis a été laissé sur votre travail livré.',
      es: 'Se dejó una opinión sobre tu trabajo entregado.',
      ht: 'Yo kite yon opinyon sou travay ou te delivre a.',
      ar: 'تم ترك ملاحظات على العمل الذي سلمته.',
    },
  },
  consulting_milestone_accepted: {
    title: {
      en: 'Milestone accepted',
      fr: 'Jalon accepté',
      es: 'Hito aceptado',
      ht: 'Etap aksepte',
      ar: 'تم قبول مرحلة',
    },
    body: {
      en: 'A milestone was accepted on your consulting engagement.',
      fr: 'Un jalon a été accepté sur votre mission de consultation.',
      es: 'Se aceptó un hito en tu encargo de consultoría.',
      ht: 'Yo aksepte yon etap sou angajman konsiltasyon ou.',
      ar: 'تم قبول مرحلة على مهمتك الاستشارية.',
    },
  },
  // G10-1: consultant payout leg (OxSteed Credit settlement on completion).
  consultant_payout_paid: {
    title: {
      en: 'Your consulting payout was paid',
      fr: 'Votre paiement de consultation a été versé',
      es: 'Tu pago de consultoría fue enviado',
      ht: 'Peman konsiltasyon ou an te peye',
      ar: 'تم دفع مستحقاتك الاستشارية',
    },
    body: {
      en: 'OxSteed paid {amount} in OxSteed Credit for {business}. Open your contractor dashboard to see the payout.',
      fr: 'OxSteed a versé {amount} en crédit OxSteed pour {business}. Ouvrez votre tableau de bord pour voir le paiement.',
      es: 'OxSteed pagó {amount} en crédito OxSteed por {business}. Abre tu panel para ver el pago.',
      ht: 'OxSteed te peye {amount} an kredi OxSteed pou {business}. Louvri tablodbò ou pou wè peman an.',
      ar: 'دفع OxSteed مبلغ {amount} برصيد OxSteed عن {business}. افتح لوحة التحكم لعرض الدفعة.',
    },
  },
  // G10-11 (D-1449): the manual session-payout mark-paid notifies the
  // consultant. Unlike the G10-1 leg above, this payout is settled
  // off-platform (bank transfer, check, cash, card terminal), so the
  // copy says "marked paid", never "paid in OxSteed Credit".
  consultant_session_payout_paid: {
    title: {
      en: 'Your consulting session payout was paid',
      fr: 'Le paiement de votre session de consultation a été effectué',
      es: 'El pago de tu sesión de consultoría fue marcado como pagado',
      ht: 'Peman sesyon konsiltasyon ou an te peye',
      ar: 'تم دفع مستحقات جلسة الاستشارة الخاصة بك',
    },
    body: {
      en: 'Your consulting session payout of {amount} was marked paid. Open your contractor dashboard to see the payout.',
      fr: 'Le paiement de {amount} pour votre session de consultation a été marqué comme payé. Ouvrez votre tableau de bord pour voir le paiement.',
      es: 'El pago de {amount} por tu sesión de consultoría fue marcado como pagado. Abre tu panel para ver el pago.',
      ht: 'Peman {amount} pou sesyon konsiltasyon ou an te make kòm peye. Louvri tablodbò ou pou wè peman an.',
      ar: 'تم تحديد دفعة جلستك الاستشارية البالغة {amount} كمدفوعة. افتح لوحة التحكم لعرض الدفعة.',
    },
  },
  consultant_payout_parked: {
    title: {
      en: 'Your consulting payout is waiting',
      fr: 'Votre paiement de consultation est en attente',
      es: 'Tu pago de consultoría está en espera',
      ht: 'Peman konsiltasyon ou an ap tann',
      ar: 'مستحقاتك الاستشارية قيد الانتظار',
    },
    body: {
      en: 'Your payout of {amount} in OxSteed Credit for {business} is waiting because the Credit rail is not available right now. It will be retried automatically; no action is needed.',
      fr: 'Votre paiement de {amount} en crédit OxSteed pour {business} est en attente car le rail de crédit n’est pas disponible pour le moment. Il sera réessayé automatiquement ; aucune action n’est requise.',
      es: 'Tu pago de {amount} en crédito OxSteed por {business} está en espera porque el rail de crédito no está disponible ahora mismo. Se reintentará automáticamente; no necesitas hacer nada.',
      ht: 'Peman {amount} an kredi OxSteed pou {business} ap tann paske ray kredi a pa disponib kounye a. Y ap eseye l ankò otomatikman; ou pa bezwen fè anyen.',
      ar: 'دفعتك البالغة {amount} برصيد OxSteed عن {business} قيد الانتظار لأن مسار الائتمان غير متاح حاليا. ستتم إعادة المحاولة تلقائيا؛ لا يلزم اتخاذ أي إجراء.',
    },
  },
  consultant_payout_failed: {
    title: {
      en: 'Your consulting payout needs attention',
      fr: 'Votre paiement de consultation nécessite votre attention',
      es: 'Tu pago de consultoría necesita atención',
      ht: 'Peman konsiltasyon ou an bezwen atansyon',
      ar: 'مستحقاتك الاستشارية تحتاج إلى انتباه',
    },
    body: {
      en: 'Your payout of {amount} in OxSteed Credit for {business} could not be completed. It will be retried automatically; if it keeps failing, contact support.',
      fr: 'Votre paiement de {amount} en crédit OxSteed pour {business} n’a pas pu être effectué. Il sera réessayé automatiquement ; s’il continue d’échouer, contactez l’assistance.',
      es: 'Tu pago de {amount} en crédito OxSteed por {business} no pudo completarse. Se reintentará automáticamente; si sigue fallando, contacta con soporte.',
      ht: 'Peman {amount} an kredi OxSteed pou {business} pa t ka fini. Y ap eseye l ankò otomatikman; si l kontinye echwe, kontakte sipò.',
      ar: 'تعذّر إكمال دفعتك البالغة {amount} برصيد OxSteed عن {business}. ستتم إعادة المحاولة تلقائيا؛ وإذا استمر الفشل، تواصل مع الدعم.',
    },
  },
  appointment_requested: {
    title: {
      en: 'New appointment request',
      fr: 'Nouvelle demande de rendez-vous',
      es: 'Nueva solicitud de cita',
      ht: 'Nouvo demann randevou',
      ar: 'طلب موعد جديد',
    },
    body: {
      en: 'Hi %{recipientName},\n\n%{otherName} has requested an appointment for %{service} on %{when}. %{locationLine}Please reply to your OxSteed dashboard to review details.',
      fr: 'Bonjour %{recipientName},\n\n%{otherName} a demandé un rendez-vous pour %{service} le %{when}. %{locationLine}Veuillez consulter votre tableau de bord OxSteed pour revoir les détails.',
      es: 'Hola %{recipientName},\n\n%{otherName} ha solicitado una cita para %{service} el %{when}. %{locationLine}Revise su panel de OxSteed para confirmar los detalles.',
      ht: 'Bonjou %{recipientName},\n\n%{otherName} mande ou yon randevou pou %{service} sou %{when}. %{locationLine}Tanpri tcheke tablodbò OxSteed ou pou w revize detay yo.',
      ar: 'مرحبًا %{recipientName}،\n\n%{otherName} قد طلب موعدًا لـ%{service} في %{when}. %{locationLine}يرجى مراجعة لوحة التحكم في OxSteed لمتابعة التفاصيل.',
    },
  },
  appointment_confirmed: {
    title: {
      en: 'Appointment confirmed',
      fr: 'Rendez-vous confirmé',
      es: 'Cita confirmada',
      ht: 'Randevou konfime',
      ar: 'تم تأكيد الموعد',
    },
    body: {
      en: 'Hi %{recipientName},\n\nGreat news — your appointment on %{when} has been confirmed.',
      fr: 'Bonjour %{recipientName},\n\nBonne nouvelle — votre rendez-vous du %{when} a été confirmé.',
      es: 'Hola %{recipientName},\n\n¡Buenas noticias! Su cita del %{when} ha sido confirmada.',
      ht: 'Bonjou %{recipientName},\n\nBèl nouvèl — randevou ou nan %{when} lan konfime deja.',
      ar: 'مرحبًا %{recipientName}،\n\nأخبار جيدة — تم تأكيد موعدك في %{when}.',
    },
  },
  appointment_cancelled: {
    title: {
      en: 'Appointment cancelled',
      fr: 'Rendez-vous annulé',
      es: 'Cita cancelada',
      ht: 'Randevou anile',
      ar: 'تم إلغاء الموعد',
    },
    body: {
      en: 'Hi %{recipientName},\n\nThe appointment scheduled for %{when} has been cancelled.',
      fr: 'Bonjour %{recipientName},\n\nLe rendez-vous prévu le %{when} a été annulé.',
      es: 'Hola %{recipientName},\n\nLa cita prevista para %{when} ha sido cancelada.',
      ht: 'Bonjou %{recipientName},\n\nRandevou ki te pwograme pou %{when} lan anile.',
      ar: 'مرحبًا %{recipientName}،\n\nتم إلغاء الموعد المقرر في %{when}.',
    },
  },
  appointment_rescheduled: {
    title: {
      en: 'Appointment time changed',
      fr: 'Horaire du rendez-vous modifié',
      es: 'Cambio de hora de la cita',
      ht: 'Lè randevou a chanje',
      ar: 'تم تغيير وقت الموعد',
    },
    body: {
      en: 'Hi %{recipientName},\n\nAn appointment time has changed. Please review the updated details in your OxSteed dashboard.',
      fr: 'Bonjour %{recipientName},\n\nL’horaire d’un rendez-vous a changé. Veuillez consulter les détails mis à jour dans votre tableau de bord OxSteed.',
      es: 'Hola %{recipientName},\n\nLa hora de una cita ha cambiado. Revisa los detalles actualizados en tu panel de OxSteed.',
      ht: 'Bonjou %{recipientName},\n\nLè yon randevou chanje. Tanpri revize detay ki ajou yo nan tablodbò OxSteed ou.',
      ar: 'مرحبًا %{recipientName}،\n\nتم تغيير وقت أحد المواعيد. يرجى مراجعة التفاصيل المحدثة في لوحة تحكم OxSteed.',
    },
  },
  reschedule_proposed: {
    title: {
      en: 'Appointment time change proposed', fr: 'Modification de rendez-vous proposée',
      es: 'Cambio de hora de cita propuesto', ht: 'Chanjman lè randevou pwopoze',
      ar: 'تم اقتراح تغيير وقت الموعد',
    },
    body: {
      en: 'A new time has been proposed. Your original appointment at %{when} still stands until accepted.',
      fr: 'Un nouvel horaire est proposé. Votre rendez-vous initial à %{when} reste valable jusqu’à acceptation.',
      es: 'Se ha propuesto otra hora. Su cita original a las %{when} sigue vigente hasta su aceptación.',
      ht: 'Yo pwopoze yon lòt lè. Randevou orijinal ou a %{when} rete menm jan jiskaske ou aksepte.',
      ar: 'تم اقتراح وقت جديد. يبقى موعدك الأصلي في %{when} قائمًا حتى الموافقة.',
    },
  },
  reschedule_declined: {
    title: {
      en: 'Appointment time change declined', fr: 'Modification de rendez-vous refusée',
      es: 'Cambio de hora de cita rechazado', ht: 'Chanjman lè randevou refize',
      ar: 'تم رفض تغيير وقت الموعد',
    },
    body: {
      en: 'The proposed time change was declined. Your original appointment at %{when} still stands.',
      fr: 'Le changement proposé a été refusé. Votre rendez-vous initial à %{when} reste valable.',
      es: 'Se rechazó el cambio propuesto. Su cita original a las %{when} sigue vigente.',
      ht: 'Yo refize chanjman lè a. Randevou orijinal ou a %{when} rete menm jan.',
      ar: 'تم رفض تغيير الوقت المقترح. يبقى موعدك الأصلي في %{when} قائمًا.',
    },
  },
  reminder_24h: {
    title: {
      en: 'Reminder: appointment tomorrow',
      fr: 'Rappel : votre rendez-vous demain',
      es: 'Recordatorio: cita mañana',
      ht: 'Rappel: randevou demen',
      ar: 'تذكير: موعدك غدًا',
    },
    body: {
      en: 'Hi %{recipientName},\n\nThis is a reminder: your appointment is tomorrow at %{when}.',
      fr: 'Bonjour %{recipientName},\n\nRappel : votre rendez-vous est prévu demain à %{when}.',
      es: 'Hola %{recipientName},\n\nRecordatorio: tu cita es mañana a las %{when}.',
      ht: 'Bonjou %{recipientName},\n\nSa se yon rapèl: randevou ou demen a %{when}.',
      ar: 'مرحبًا %{recipientName}،\n\nهذا تذكير: موعدك غدًا الساعة %{when}.',
    },
  },
  reminder_2h: {
    title: {
      en: 'Your appointment in 2 hours',
      fr: 'Votre rendez-vous dans 2 heures',
      es: 'Tu cita en 2 horas',
      ht: 'Randevou ou nan 2 èdtan',
      ar: 'موعدك بعد ساعتين',
    },
    body: {
      en: 'Hi %{recipientName},\n\nReminder — your appointment is about to start at %{when}.',
      fr: 'Bonjour %{recipientName},\n\nRappel — votre rendez-vous doit commencer à %{when}.',
      es: 'Hola %{recipientName},\n\nRecordatorio: tu cita comenzará a las %{when}.',
      ht: 'Bonjou %{recipientName},\n\nRappel — randevou ou ap kòmanse nan %{when}.',
      ar: 'مرحبًا %{recipientName}،\n\nتذكير — سيبدأ موعدك في %{when}.',
    },
  },
  reminder_same_day: {
    title: {
      en: 'Reminder: appointment today',
      fr: 'Rappel : rendez-vous aujourd\'hui',
      es: 'Recordatorio: cita hoy',
      ht: 'Rappel: randevou jodi a',
      ar: 'تذكير: موعدك اليوم',
    },
    body: {
      en: 'Hi %{recipientName},\n\nJust a reminder — your appointment is today at %{when}.',
      fr: 'Bonjour %{recipientName},\n\nSimple rappel — votre rendez-vous est aujourd\'hui à %{when}.',
      es: 'Hola %{recipientName},\n\nSolo un recordatorio: tu cita es hoy a las %{when}.',
      ht: 'Bonjou %{recipientName},\n\nRappel senp — randevou ou jodi a a %{when}.',
      ar: 'مرحبًا %{recipientName}،\n\nمجرد تذكير — موعدك اليوم في %{when}.',
    },
  },
  appointment_completed: {
    title: {
      en: 'Appointment completed',
      fr: 'Rendez-vous terminé',
      es: 'Cita completada',
      ht: 'Randevou fini',
      ar: 'تم اكتمال الموعد',
    },
    body: {
      en: 'Hi %{recipientName},\n\nYour appointment has been marked as complete.',
      fr: 'Bonjour %{recipientName},\n\nVotre rendez-vous a été marqué comme terminé.',
      es: 'Hola %{recipientName},\n\nTu cita se ha marcado como completada.',
      ht: 'Bonjou %{recipientName},\n\nYo make randevou ou kòm konplè.',
      ar: 'مرحبًا %{recipientName}،\n\nتم وضع علامة على موعدك كمكتمل.',
    },
  },
  background_check_passed: {
    title: {
      en: 'Background check passed!',
      fr: 'Vérification des antécédents réussie !',
      es: '¡Verificación de antecedentes aprobada!',
      ht: 'Verifikasyon background ou pase!',
      ar: 'اجتزت فحص الخلفية!',
    },
    body: {
      en: 'Your Verified badge is now live on your profile.',
      fr: 'Votre badge Vérifié est désormais actif sur votre profil.',
      es: 'Tu insignia Verificado ya está activa en tu perfil.',
      ht: 'Badj Verifye ou aktif kounye a sou pwofil ou.',
      ar: 'شارة "تم التحقق" نشطة الآن على ملفك الشخصي.',
    },
  },
  background_check_failed: {
    title: {
      en: 'Background check update',
      fr: 'Mise à jour de la vérification des antécédents',
      es: 'Actualización de verificación de antecedentes',
      ht: 'Mizajou verifikasyon background',
      ar: 'تحديث فحص الخلفية',
    },
    body: {
      en: 'Action required on your account. Please check your email.',
      fr: 'Une action est requise sur votre compte. Veuillez vérifier votre e-mail.',
      es: 'Se requiere acción en tu cuenta. Por favor revisa tu correo electrónico.',
      ht: 'Aksyon obligatwa sou kont ou. Tanpri tcheke imèl ou.',
      ar: 'مطلوب إجراء على حسابك. يرجى مراجعة بريدك الإلكتروني.',
    },
  },
  health_alert_no_recent_reviews: {
    title: {
      en: 'No recent reviews',
      fr: 'Aucun avis récent',
      es: 'Sin reseñas recientes',
      ht: 'Pa gen evalyasyon resan',
      ar: 'لا توجد تقييمات حديثة',
    },
    body: {
      en: 'You have not received any reviews in the past 30 days. Consider sending review requests to recent customers.',
      fr: "Vous n'avez reçu aucun avis au cours des 30 derniers jours. Envisagez d'envoyer des demandes d'avis à vos clients récents.",
      es: 'No has recibido ninguna reseña en los últimos 30 días. Considera enviar solicitudes de reseña a clientes recientes.',
      ht: 'Ou pa resevwa okenn evalyasyon nan 30 dènye jou yo. Konsidere voye demann evalyasyon bay kliyan resan yo.',
      ar: 'لم تتلقَّ أي تقييمات خلال الـ 30 يومًا الماضية. فكر في إرسال طلبات تقييم إلى عملائك الأخيرين.',
    },
  },
  health_alert_low_rating: {
    title: {
      en: 'Low average rating',
      fr: 'Note moyenne faible',
      es: 'Calificación promedio baja',
      ht: 'Nòt mwayen ba',
      ar: 'متوسط تقييم منخفض',
    },
    body: {
      en: 'Your average rating is below 3.5. Respond to reviews and improve service quality.',
      fr: 'Votre note moyenne est inférieure à 3,5. Répondez aux avis et améliorez la qualité du service.',
      es: 'Tu calificación promedio está por debajo de 3.5. Responde a las reseñas y mejora la calidad del servicio.',
      ht: 'Nòt mwayen ou anba 3,5. Repon evalyasyon yo epi amelyore kalite sèvis la.',
      ar: 'متوسط تقييمك أقل من 3.5. استجب للتقييمات وحسّن جودة الخدمة.',
    },
  },
  health_alert_overdue_invoices: {
    title: {
      en: 'Overdue invoices',
      fr: 'Factures en retard',
      es: 'Facturas vencidas',
      ht: 'Faktè an reta',
      ar: 'فواتير متأخرة',
    },
    body: {
      en: 'You have overdue invoice(s). Follow up with customers to collect payment.',
      fr: 'Vous avez des factures en retard. Relancez vos clients pour percevoir le paiement.',
      es: 'Tienes facturas vencidas. Haz un seguimiento con los clientes para cobrar.',
      ht: 'Ou gen faktè ki an reta. Kontakte kliyan yo pou kolekte peman.',
      ar: 'لديك فواتير متأخرة. تابع مع العملاء لتحصيل الدفع.',
    },
  },
  // N14 (D-729): account_banned / account_restored were sent with no
  // template and no title at any site (toggleUserBan and the two
  // notifyUserAccountEvent callers), so the notice was lost on the
  // NOT NULL title insert. The ban body stays static: the reason rides
  // in the notification data, not in params.
  account_banned: {
    title: {
      en: 'Account banned',
      fr: 'Compte banni',
      es: 'Cuenta suspendida',
      ht: 'Kont ou an bloke',
      ar: 'تم حظر الحساب',
    },
    body: {
      en: 'Your account was banned. Contact support if you believe this is a mistake.',
      fr: 'Votre compte a été banni. Contactez le support si vous pensez qu’il s’agit d’une erreur.',
      es: 'Tu cuenta fue suspendida. Contacta con soporte si crees que es un error.',
      ht: 'Yo bloke kont ou. Kontakte sipò a si ou panse se yon erè.',
      ar: 'تم حظر حسابك. اتصل بالدعم إذا كنت تعتقد أن هذا خطأ.',
    },
  },
  account_restored: {
    title: {
      en: 'Account restored',
      fr: 'Compte restauré',
      es: 'Cuenta restaurada',
      ht: 'Kont ou an retabli',
      ar: 'تمت استعادة الحساب',
    },
    body: {
      en: 'Your account has been restored. You can sign in again.',
      fr: 'Votre compte a été restauré. Vous pouvez vous reconnecter.',
      es: 'Tu cuenta ha sido restaurada. Ya puedes iniciar sesión.',
      ht: 'Yo retabli kont ou. Ou ka konekte ankò.',
      ar: 'تمت استعادة حسابك. يمكنك تسجيل الدخول مرة أخرى.',
    },
  },
  // S-H1 (D-844): the same N14 loss in four more types — sent with no
  // template and no title at any site (notifyUserAccountEvent passes no
  // title/body), so the notice was lost on the NOT NULL title insert.
  // The bodies stay static: the reason rides in the notification data,
  // not in params, exactly like account_banned.
  account_deletion_scheduled: {
    title: {
      en: 'Account deletion scheduled',
      fr: 'Suppression de compte programmée',
      es: 'Eliminación de cuenta programada',
      ht: 'Sipresyon kont ou pwograme',
      ar: 'تم جدولة حذف الحساب',
    },
    body: {
      en: 'Your account is scheduled for deletion. Contact support if you believe this is a mistake.',
      fr: 'Votre compte est programmé pour suppression. Contactez le support si vous pensez qu’il s’agit d’une erreur.',
      es: 'Tu cuenta está programada para su eliminación. Contacta con soporte si crees que es un error.',
      ht: 'Yo pwograme kont ou pou sipresyon. Kontakte sipò a si ou panse se yon erè.',
      ar: 'تمت جدولة حذف حسابك. اتصل بالدعم إذا كنت تعتقد أن هذا خطأ.',
    },
  },
  account_suspended: {
    title: {
      en: 'Account suspended',
      fr: 'Compte suspendu',
      es: 'Cuenta suspendida',
      ht: 'Kont ou an sispann',
      ar: 'تم تعليق الحساب',
    },
    body: {
      en: 'Your account was suspended. Contact support if you believe this is a mistake.',
      fr: 'Votre compte a été suspendu. Contactez le support si vous pensez qu’il s’agit d’une erreur.',
      es: 'Tu cuenta fue suspendida. Contacta con soporte si crees que es un error.',
      ht: 'Yo sispann kont ou. Kontakte sipò a si ou panse se yon erè.',
      ar: 'تم تعليق حسابك. اتصل بالدعم إذا كنت تعتقد أن هذا خطأ.',
    },
  },
  account_restricted: {
    title: {
      en: 'Account restricted',
      fr: 'Compte restreint',
      es: 'Cuenta restringida',
      ht: 'Kont ou an restrenn',
      ar: 'تم تقييد الحساب',
    },
    body: {
      en: 'Your account was restricted. Contact support if you believe this is a mistake.',
      fr: 'Votre compte a été restreint. Contactez le support si vous pensez qu’il s’agit d’une erreur.',
      es: 'Tu cuenta fue restringida. Contacta con soporte si crees que es un error.',
      ht: 'Yo restrenn kont ou. Kontakte sipò a si ou panse se yon erè.',
      ar: 'تم تقييد حسابك. اتصل بالدعم إذا كنت تعتقد أن هذا خطأ.',
    },
  },
  admin_warning: {
    title: {
      en: 'Warning from OxSteed',
      fr: 'Avertissement d’OxSteed',
      es: 'Advertencia de OxSteed',
      ht: 'Avètisman OxSteed',
      ar: 'تحذير من OxSteed',
    },
    body: {
      en: 'You received an official warning from an administrator. Review the reason in your account.',
      fr: 'Vous avez reçu un avertissement officiel d’un administrateur. Consultez le motif dans votre compte.',
      es: 'Recibiste una advertencia oficial de un administrador. Revisa el motivo en tu cuenta.',
      ht: 'Ou resevwa yon avètisman ofisyèl nan men yon administratè. Gade rezon an nan kont ou.',
      ar: 'تلقيت تحذيرًا رسميًا من أحد المسؤولين. راجع السبب في حسابك.',
    },
  },
};

const EMAIL_TEMPLATES = {
  button_text: {
    affiliate_payout_processed: {
      en: 'View Earnings',
      fr: 'Voir les gains',
      es: 'Ver ganancias',
      ht: 'Gade benefis',
      ar: 'عرض الأرباح',
    },
    affiliate_payout_voided: {
      en: 'View Earnings',
      fr: 'Voir les gains',
      es: 'Ver ganancias',
      ht: 'Gade benefis',
      ar: 'عرض الأرباح',
    },
    bid_accepted: {
      en: 'View Job',
      fr: 'Voir l\'offre',
      es: 'Ver trabajo',
      ht: 'Gade Travay',
      ar: 'عرض المهمة',
    },
    // Group 17 slice 2 (D-1037; 859): the email button for a case
    // assigned to the recipient.
    review_case_assigned: {
      en: 'View Queue',
      fr: 'Voir la file',
      es: 'Ver cola',
      ht: 'Gade lis la',
      ar: 'عرض القائمة',
    },
    // Group 17 slice 4 (D-1048; 870): the email button for a case the
    // applicant responded to.
    review_case_response: {
      en: 'View Queue',
      fr: 'Voir la file',
      es: 'Ver cola',
      ht: 'Gade lis la',
      ar: 'عرض القائمة',
    },
    reengagement_nudge: {
      en: 'Post a New Job',
      fr: 'Publier un nouveau travail',
      es: 'Publicar un nuevo trabajo',
      ht: 'Pibliye yon nouvo travay',
      ar: 'انشر مهمة جديدة',
    },
    payment_released: {
      en: 'View Earnings',
      fr: 'Voir les gains',
      es: 'Ver ganancias',
      ht: 'Gade benefis',
      ar: 'عرض الأرباح',
    },
    payment_receipt: {
      en: 'View Job',
      fr: 'Voir la mission',
      es: 'Ver trabajo',
      ht: 'Gade travay la',
      ar: 'عرض المهمة',
    },
    refund: {
      en: 'View Job', fr: 'Voir la mission', es: 'Ver trabajo', ht: 'Gade travay la', ar: 'عرض المهمة',
    },
    refund_failed: {
      en: 'Review Refund', fr: 'Vérifier le remboursement', es: 'Revisar reembolso', ht: 'Revize ranbousman', ar: 'مراجعة الاسترداد',
    },
    subscription_renewed: {
      en: 'View Billing',
      fr: 'Voir la facturation',
      es: 'Ver facturación',
      ht: 'Gade peman',
      ar: 'عرض الفواتير',
    },
    subscription_cancelled: {
      en: 'Renew Plan',
      fr: 'Renouveler le plan',
      es: 'Renovar plan',
      ht: 'Renouvle plan an',
      ar: 'تجديد الخطة',
    },
    subscription_past_due: {
      en: 'Update Payment',
      fr: 'Mettre à jour le paiement',
      es: 'Actualizar pago',
      ht: 'Mete ajou peman an',
      ar: 'تحديث الدفع',
    },
    dispute_update: {
      en: 'View Dispute',
      fr: 'Voir le litige',
      es: 'Ver disputa',
      ht: 'Gade dosi diskisyon an',
      ar: 'عرض النزاع',
    },
    dispute_opened_against: {
      en: 'View Dispute', fr: 'Voir le litige', es: 'Ver disputa', ht: 'Gade dosi diskisyon an', ar: 'عرض النزاع',
    },
    marketplace_return_requested: {
      en: 'View Return Requests', fr: 'Voir les retours', es: 'Ver devoluciones', ht: 'Gade retou yo', ar: 'عرض طلبات الإرجاع',
    },
    dispute_under_review: {
      en: 'View Dispute', fr: 'Voir le litige', es: 'Ver disputa', ht: 'Gade dosi diskisyon an', ar: 'عرض النزاع',
    },
    dispute_resolved: {
      en: 'View Dispute', fr: 'Voir le litige', es: 'Ver disputa', ht: 'Gade dosi diskisyon an', ar: 'عرض النزاع',
    },
    payout_released: {
      en: 'View Earnings',
      fr: 'Voir les gains',
      es: 'Ver ganancias',
      ht: 'Gade benefis',
      ar: 'عرض الأرباح',
    },
    payout_deposited: {
      en: 'View Earnings',
      fr: 'Voir les gains',
      es: 'Ver ganancias',
      ht: 'Gade benefis',
      ar: 'عرض الأرباح',
    },
    payout_draft_created: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    payout_requested: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    payout_approved: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    driver_approved: {
      en: 'View Driving',
      fr: 'Voir la conduite',
      es: 'Ver conducción',
      ht: 'Gade kondwi',
      ar: 'عرض القيادة',
    },
    driver_approval_reset: {
      en: 'View Driving',
      fr: 'Voir la conduite',
      es: 'Ver conducción',
      ht: 'Gade kondwi',
      ar: 'عرض القيادة',
    },
    driver_document_verified: {
      en: 'View Driving',
      fr: 'Voir la conduite',
      es: 'Ver conducción',
      ht: 'Gade kondwi',
      ar: 'عرض القيادة',
    },
    driver_document_rejected: {
      en: 'View Driving',
      fr: 'Voir la conduite',
      es: 'Ver conducción',
      ht: 'Gade kondwi',
      ar: 'عرض القيادة',
    },
    driver_payout_approved: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    driver_payout_paid: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    driver_payout_voided: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    delivery_offer_digest: {
      en: 'View Driving',
      fr: 'Voir la conduite',
      es: 'Ver conducción',
      ht: 'Gade kondwi',
      ar: 'عرض القيادة',
    },
    // N14 (D-729): button labels for the two literal delivery: types;
    // their T entries live in localDeliveryNotifications.js.
    'delivery:tracking_stale': {
      en: 'View Delivery',
      fr: 'Voir la livraison',
      es: 'Ver entrega',
      ht: 'Gade livrezon an',
      ar: 'عرض التوصيل',
    },
    'delivery:weekly_report_ready': {
      en: 'View Report',
      fr: 'Voir le rapport',
      es: 'Ver informe',
      ht: 'Gade rapò a',
      ar: 'عرض التقرير',
    },
    payout_failed: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    payout_rejected: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    payout_reversed: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    bid_received: {
      en: 'View Job',
      fr: 'Voir l\'offre',
      es: 'Ver trabajo',
      ht: 'Gade Travay',
      ar: 'عرض المهمة',
    },
    booking_request_new: {
      en: 'View Booking Request',
      fr: 'Voir la demande de réservation',
      es: 'Ver solicitud de reserva',
      ht: 'Gade demann rezèvasyon an',
      ar: 'عرض طلب الحجز',
    },
    booking_recipient_invite: {
      en: 'View Booking',
      fr: 'Voir la réservation',
      es: 'Ver reserva',
      ht: 'Gade rezervasyon an',
      ar: 'عرض الحجز',
    },
    franchise_territory_invitation: {
      en: 'Review Invitation',
      fr: 'Voir l’invitation',
      es: 'Revisar invitación',
      ht: 'Gade envitasyon an',
      ar: 'مراجعة الدعوة',
    },
    franchise_application_status_changed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_territory_offered: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_interview_proposed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_document_reviewed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_followup_replied: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_readiness_reviewed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_training_assigned: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_team_assigned: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_manager_assignment: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_invitation_answered: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_announcement_posted: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_corrective_action_reviewed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_candidate_decided: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_location_added: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_candidate_promoted: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_agreement_updated: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_handoff_initiated: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_handoff_cancelled: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_escalation_created: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_candidate_proposed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_handoff_decided: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_territory_access_removed: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_exception_escalated: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_remediation_assigned: {
      en: 'View Application',
      fr: 'Voir la demande',
      es: 'Ver solicitud',
      ht: 'Gade aplikasyon an',
      ar: 'عرض الطلب',
    },
    franchise_training_escalation_resolved: {
      en: 'View Territory',
      fr: 'Voir le territoire',
      es: 'Ver territorio',
      ht: 'Gade teritwa a',
      ar: 'عرض الإقليم',
    },
    franchise_ops_appointment_updated: {
      en: 'View Territory',
      fr: 'Voir le territoire',
      es: 'Ver territorio',
      ht: 'Gade teritwa a',
      ar: 'عرض الإقليم',
    },
    booking_site_contact_link: {
      en: 'View Booking Status',
      fr: 'Voir le statut de la réservation',
      es: 'Ver estado de la reserva',
      ht: 'Gade estati rezervasyon an',
      ar: 'عرض حالة الحجز',
    },
    booking_recipient_response: {
      en: 'View Bookings',
      fr: 'Voir les réservations',
      es: 'Ver reservas',
      ht: 'Gade rezervasyon yo',
      ar: 'عرض الحجوزات',
    },
    household_delegate_invite: {
      en: 'View Household',
      fr: 'Voir le foyer',
      es: 'Ver hogar',
      ht: 'Gade kay la',
      ar: 'عرض الأسرة',
    },
    household_delegation_update: {
      en: 'View Household',
      fr: 'Voir le foyer',
      es: 'Ver hogar',
      ht: 'Gade kay la',
      ar: 'عرض الأسرة',
    },
    household_spending_request: {
      en: 'View Household',
      fr: 'Voir le foyer',
      es: 'Ver hogar',
      ht: 'Gade kay la',
      ar: 'عرض الأسرة',
    },
    household_visit_update: {
      en: 'View Household',
      fr: 'Voir le foyer',
      es: 'Ver hogar',
      ht: 'Gade kay la',
      ar: 'عرض الأسرة',
    },
    booking_accepted: {
      en: 'View Calendar',
      fr: 'Voir le calendrier',
      es: 'Ver calendario',
      ht: 'Gade kalandriye a',
      ar: 'عرض الجدول الزمني',
    },
    booking_declined: {
      en: 'Post as Job',
      fr: 'Publier comme annonce',
      es: 'Publicar como trabajo',
      ht: 'Pibliye kòm travay',
      ar: 'نشر كوظيفة',
    },
    booking_cancelled: {
      en: 'View Bookings',
      fr: 'Voir les réservations',
      es: 'Ver reservas',
      ht: 'Gade randevou yo',
      ar: 'عرض الحجوزات',
    },
    booking_transferred: {
      en: 'View Bookings',
      fr: 'Voir les réservations',
      es: 'Ver reservas',
      ht: 'Gade rezèvasyon yo',
      ar: 'عرض الحجوزات',
    },
    booking_dispatched: {
      en: 'View Bookings',
      fr: 'Voir les réservations',
      es: 'Ver reservas',
      ht: 'Gade rezèvasyon yo',
      ar: 'عرض الحجوزات',
    },
    consulting_session_scheduled: {
      en: 'View Sessions',
      fr: 'Voir les séances',
      es: 'Ver sesiones',
      ht: 'Gade sesyon yo',
      ar: 'عرض الجلسات',
    },
    // S-C2 (D-730) + S-D2 (D-731): button labels for the 24 consulting
    // types; proposals point at the proposal, sessions at the sessions,
    // engagement events at the engagement.
    consulting_proposal_sent: {
      en: 'View Proposal',
      fr: 'Voir la proposition',
      es: 'Ver propuesta',
      ht: 'Gade pwopozisyon an',
      ar: 'عرض الاقتراح',
    },
    consulting_proposal_approved: {
      en: 'View Proposal',
      fr: 'Voir la proposition',
      es: 'Ver propuesta',
      ht: 'Gade pwopozisyon an',
      ar: 'عرض الاقتراح',
    },
    consulting_proposal_rejected: {
      en: 'View Proposal',
      fr: 'Voir la proposition',
      es: 'Ver propuesta',
      ht: 'Gade pwopozisyon an',
      ar: 'عرض الاقتراح',
    },
    consulting_proposal_withdrawn: {
      en: 'View Proposal',
      fr: 'Voir la proposition',
      es: 'Ver propuesta',
      ht: 'Gade pwopozisyon an',
      ar: 'عرض الاقتراح',
    },
    // Dec 6 Group 10 audit cycle (G10-19, G10-A2): decision notices point
    // at the consultant dashboard.
    consultant_profile_approved: {
      en: 'View Dashboard',
      fr: 'Voir le tableau de bord',
      es: 'Ver panel',
      ht: 'Gade tablodbò a',
      ar: 'عرض لوحة التحكم',
    },
    consultant_profile_declined: {
      en: 'View Dashboard',
      fr: 'Voir le tableau de bord',
      es: 'Ver panel',
      ht: 'Gade tablodbò a',
      ar: 'عرض لوحة التحكم',
    },
    consultant_cut_approved: {
      en: 'View Dashboard',
      fr: 'Voir le tableau de bord',
      es: 'Ver panel',
      ht: 'Gade tablodbò a',
      ar: 'عرض لوحة التحكم',
    },
    consultant_cut_denied: {
      en: 'View Dashboard',
      fr: 'Voir le tableau de bord',
      es: 'Ver panel',
      ht: 'Gade tablodbò a',
      ar: 'عرض لوحة التحكم',
    },
    consulting_session_reschedule_proposed: {
      en: 'View Sessions',
      fr: 'Voir les séances',
      es: 'Ver sesiones',
      ht: 'Gade sesyon yo',
      ar: 'عرض الجلسات',
    },
    consulting_session_reschedule_accepted: {
      en: 'View Sessions',
      fr: 'Voir les séances',
      es: 'Ver sesiones',
      ht: 'Gade sesyon yo',
      ar: 'عرض الجلسات',
    },
    consulting_session_reschedule_declined: {
      en: 'View Sessions',
      fr: 'Voir les séances',
      es: 'Ver sesiones',
      ht: 'Gade sesyon yo',
      ar: 'عرض الجلسات',
    },
    consulting_session_cancelled: {
      en: 'View Sessions',
      fr: 'Voir les séances',
      es: 'Ver sesiones',
      ht: 'Gade sesyon yo',
      ar: 'عرض الجلسات',
    },
    consulting_session_attendance_confirmed: {
      en: 'View Sessions',
      fr: 'Voir les séances',
      es: 'Ver sesiones',
      ht: 'Gade sesyon yo',
      ar: 'عرض الجلسات',
    },
    consulting_change_requested: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_change_approved: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_change_rejected: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_engagement_paused: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_engagement_resumed: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_closeout_confirmed: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_follow_up_scheduled: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_feedback_requested: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_engagement_archived: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_participant_added: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_confidentiality_acknowledged: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_engagement_started: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_draft_delivered: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_deliverable_feedback: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    consulting_milestone_accepted: {
      en: 'View Engagement',
      fr: 'Voir la mission',
      es: 'Ver encargo',
      ht: 'Gade angajman an',
      ar: 'عرض المهمة',
    },
    // N15 (D-744): Invest money-event buttons.
    invest_distribution_paid: {
      en: 'View Investments',
      fr: 'Voir les investissements',
      es: 'Ver inversiones',
      ht: 'Gade envestisman yo',
      ar: 'عرض الاستثمارات',
    },
    invest_proceeds_released: {
      en: 'View Investments',
      fr: 'Voir les investissements',
      es: 'Ver inversiones',
      ht: 'Gade envestisman yo',
      ar: 'عرض الاستثمارات',
    },
    invest_raise_closed: {
      en: 'View Investments',
      fr: 'Voir les investissements',
      es: 'Ver inversiones',
      ht: 'Gade envestisman yo',
      ar: 'عرض الاستثمارات',
    },
    invest_commitment_excluded: {
      en: 'View Investments',
      fr: 'Voir les investissements',
      es: 'Ver inversiones',
      ht: 'Gade envestisman yo',
      ar: 'عرض الاستثمارات',
    },
    invest_amendment_reconfirmation_requested: {
      en: 'Review Amendment',
      fr: 'Revoir la modification',
      es: 'Revisar modificación',
      ht: 'Revize modifikasyon an',
      ar: 'مراجعة التعديل',
    },
    // 729 (D-772): Invest reporting-audience buttons.
    invest_reporting_audience_granted: {
      en: 'View Reporting',
      fr: 'Voir les rapports',
      es: 'Ver informes',
      ht: 'Gade rapò yo',
      ar: 'عرض التقارير',
    },
    invest_reporting_audience_changed: {
      en: 'View Reporting',
      fr: 'Voir les rapports',
      es: 'Ver informes',
      ht: 'Gade rapò yo',
      ar: 'عرض التقارير',
    },
    // 737 (D-780): the removed notice points at Settings to re-apply,
    // not at the dashboard the holder can no longer open.
    invest_reporting_audience_removed: {
      en: 'Request Access',
      fr: 'Demander l’accès',
      es: 'Solicitar acceso',
      ht: 'Mande aksè',
      ar: 'طلب الوصول',
    },
    // G14-B2 (D-849): the suspended notice points at Settings too — a
    // suspended holder cannot open the dashboard either.
    invest_reporting_audience_suspended: {
      en: 'Review Applications',
      fr: 'Voir les demandes',
      es: 'Revisar solicitudes',
      ht: 'Gade demann yo',
      ar: 'مراجعة الطلبات',
    },
    // G10-1: consultant payout leg.
    consultant_payout_paid: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    consultant_payout_parked: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    consultant_payout_failed: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
    // G10-11 (D-1449): manual session-payout mark-paid notice.
    consultant_session_payout_paid: {
      en: 'View Payouts',
      fr: 'Voir les paiements',
      es: 'Ver pagos',
      ht: 'Gade peman yo',
      ar: 'عرض المدفوعات',
    },
  // R9 (D-734): booking_auto_completed and booking_auto_released were
  // pasted here in T shape (title/body objects) instead of flat locale
  // strings, so tNotifEmail fell back to 'View Dashboard' for both.
  // They are flat labels now; the T templates above are untouched.
  booking_auto_completed: {
    en: 'View Bookings',
    fr: 'Voir les réservations',
    es: 'Ver reservas',
    ht: 'Gade rezèvasyon yo',
    ar: 'عرض الحجوزات',
  },
  booking_auto_released: {
    en: 'View Bookings',
    fr: 'Voir les réservations',
    es: 'Ver reservas',
    ht: 'Gade rezèvasyon yo',
    ar: 'عرض الحجوزات',
  },
  booking_auto_posted: {
    en: 'View Job',
    fr: 'Voir l’annonce',
    es: 'Ver trabajo',
    ht: 'Gade travay la',
    ar: 'عرض الوظيفة',
  },
  booking_counter_proposed: {
    en: 'View Booking',
    fr: 'Voir la réservation',
    es: 'Ver reserva',
    ht: 'Gade rezèvasyon an',
    ar: 'عرض الحجز',
  },
  booking_counter_accepted: {
    en: 'View Bookings',
    fr: 'Voir les réservations',
    es: 'Ver reservas',
    ht: 'Gade rezèvasyon yo',
    ar: 'عرض الحجوزات',
  },
  booking_counter_declined: {
    en: 'View Bookings',
    fr: 'Voir les réservations',
    es: 'Ver reservas',
    ht: 'Gade rezèvasyon yo',
    ar: 'عرض الحجوزات',
  },
  booking_expired: {
    en: 'View Bookings',
    fr: 'Voir les réservations',
    es: 'Ver reservas',
    ht: 'Gade rezèvasyon yo',
    ar: 'عرض الحجوزات',
  },
  recurring_booking_new: {
    en: 'View Calendar',
    fr: 'Voir le calendrier',
    es: 'Ver calendario',
    ht: 'Gade kalandriye a',
    ar: 'عرض التقويم',
  },
  booking_request_expired: {
    en: 'Post as Job',
    fr: 'Publier comme annonce',
    es: 'Publicar como trabajo',
    ht: 'Pibliye kòm travay',
    ar: 'نشر كوظيفة',
  },
    account_banned: {
      en: 'Contact Support',
      fr: 'Contacter le support',
      es: 'Contactar soporte',
      ht: 'Rele sipò a',
      ar: 'الاتصال بالدعم',
    },
    account_restored: {
      en: 'Sign In',
      fr: 'Se connecter',
      es: 'Iniciar sesión',
      ht: 'Konekte',
      ar: 'تسجيل الدخول',
    },
    account_suspended: {
      en: 'Contact Support',
      fr: 'Contacter le support',
      es: 'Contactar soporte',
      ht: 'Rele sipò a',
      ar: 'الاتصال بالدعم',
    },
    account_restricted: {
      en: 'Contact Support',
      fr: 'Contacter le support',
      es: 'Contactar soporte',
      ht: 'Rele sipò a',
      ar: 'الاتصال بالدعم',
    },
    account_deletion_scheduled: {
      en: 'Contact Support',
      fr: 'Contacter le support',
      es: 'Contactar soporte',
      ht: 'Rele sipò a',
      ar: 'الاتصال بالدعم',
    },
    admin_warning: {
      en: 'Contact Support',
      fr: 'Contacter le support',
      es: 'Contactar soporte',
      ht: 'Rele sipò a',
      ar: 'الاتصال بالدعم',
    },
    default: {
      en: 'View Dashboard',
      fr: 'Voir le tableau de bord',
      es: 'Ver panel',
      ht: 'Gade tablodbò a',
      ar: 'عرض لوحة التحكم',
    },
    statement_ready: {
      en: 'View Statement',
      fr: 'Voir le relevé',
      es: 'Ver estado de cuenta',
      ht: 'Gade releve a',
      ar: 'عرض كشف الحساب',
    },
    statement_amended: {
      en: 'View Corrected Statement',
      fr: 'Voir le relevé corrigé',
      es: 'Ver estado de cuenta corregido',
      ht: 'Gade releve korije a',
      ar: 'عرض كشف الحساب المصحح',
    },
    // G14-B12 (D-857): the snapshot-decision email links to the statements center.
    statement_snapshot_decided: {
      en: 'View Statements',
      fr: 'Voir les relevés',
      es: 'Ver estados de cuenta',
      ht: 'Gade releve yo',
      ar: 'عرض كشوفات الحساب',
    },
    // Slice 6h (790, D-870): the return-resolution email links to the order.
    supplier_return_resolved: {
      en: 'View Order',
      fr: 'Voir la commande',
      es: 'Ver pedido',
      ht: 'Gade kòmand lan',
      ar: 'عرض الطلب',
    },
    // G15-B4 (D-905): the shipped/delayed emails link to the order, the
    // same way as the accept/decline and return-resolution emails.
    supplier_order_shipped: {
      en: 'View Order',
      fr: 'Voir la commande',
      es: 'Ver pedido',
      ht: 'Gade kòmand lan',
      ar: 'عرض الطلب',
    },
    supplier_order_ready: {
      en: 'View Order',
      fr: 'Voir la commande',
      es: 'Ver pedido',
      ht: 'Gade kòmand lan',
      ar: 'عرض الطلب',
    },
    supplier_order_delayed: {
      en: 'View Order',
      fr: 'Voir la commande',
      es: 'Ver pedido',
      ht: 'Gade kòmand lan',
      ar: 'عرض الطلب',
    },
    // G15-B3 (D-906): the ship-back email links to the affiliate
    // dashboard (the supplier's queue); the reminder links to the order.
    supplier_return_shipped_back: {
      en: 'View Affiliate Dashboard',
      fr: 'Voir le tableau de bord affilié',
      es: 'Ver panel de afiliados',
      ht: 'Gade tablodbò afilye a',
      ar: 'عرض لوحة تحكم الشركاء',
    },
    supplier_return_ship_reminder: {
      en: 'View Order',
      fr: 'Voir la commande',
      es: 'Ver pedido',
      ht: 'Gade kòmand lan',
      ar: 'عرض الطلب',
    },
    // Slice 7b (800, D-882): the closure email links to the affiliate dashboard.
    affiliate_program_closed: {
      en: 'View Program',
      fr: 'Voir le programme',
      es: 'Ver programa',
      ht: 'Gade pwogram nan',
      ar: 'عرض البرنامج',
    },
    // G15-A7 (D-904): the queue-decision emails link to the affiliate dashboard.
    affiliate_correction_request_created: {
      en: 'View Affiliate Queues',
      fr: 'Voir les files affiliées',
      es: 'Ver colas de afiliados',
      ht: 'Gade ke afilye yo',
      ar: 'عرض قوائم الشركاء',
    },
    affiliate_statement_dispute_created: {
      en: 'View Affiliate Queues',
      fr: 'Voir les files affiliées',
      es: 'Ver colas de afiliados',
      ht: 'Gade ke afilye yo',
      ar: 'عرض قوائم الشركاء',
    },
    affiliate_correction_request_decided: {
      en: 'View Affiliate Dashboard',
      fr: 'Voir le tableau de bord affilié',
      es: 'Ver panel de afiliados',
      ht: 'Gade tablodbò afilye a',
      ar: 'عرض لوحة تحكم الشركاء',
    },
    affiliate_statement_dispute_decided: {
      en: 'View Affiliate Dashboard',
      fr: 'Voir le tableau de bord affilié',
      es: 'Ver panel de afiliados',
      ht: 'Gade tablodbò afilye a',
      ar: 'عرض لوحة تحكم الشركاء',
    },
    affiliate_disputed_commission_decided: {
      en: 'View Affiliate Dashboard',
      fr: 'Voir le tableau de bord affilié',
      es: 'Ver panel de afiliados',
      ht: 'Gade tablodbò afilye a',
      ar: 'عرض لوحة تحكم الشركاء',
    },
    supplier_order_escalation_resolved: {
      en: 'View Affiliate Dashboard',
      fr: 'Voir le tableau de bord affilié',
      es: 'Ver panel de afiliados',
      ht: 'Gade tablodbò afilye a',
      ar: 'عرض لوحة تحكم الشركاء',
    },
    audit_request_received: {
      en: 'View Audit Queue',
      fr: 'Voir la file d’audit',
      es: 'Ver cola de auditoría',
      ht: 'Gade ke odit la',
      ar: 'عرض قائمة التدقيق',
    },
    audit_review_completed: {
      en: 'View Audit Request',
      fr: 'Voir la demande d’audit',
      es: 'Ver solicitud de auditoría',
      ht: 'Gade demann odit la',
      ar: 'عرض طلب التدقيق',
    },
    // G14-A2 (D-847): the mid-flight notices link to the same request.
    audit_share_granted: {
      en: 'View Audit Request',
      fr: 'Voir la demande d’audit',
      es: 'Ver solicitud de auditoría',
      ht: 'Gade demann odit la',
      ar: 'عرض طلب التدقيق',
    },
    audit_message_received: {
      en: 'View Audit Request',
      fr: 'Voir la demande d’audit',
      es: 'Ver solicitud de auditoría',
      ht: 'Gade demann odit la',
      ar: 'عرض طلب التدقيق',
    },
    audit_receipt_recorded: {
      en: 'View Audit Request',
      fr: 'Voir la demande d’audit',
      es: 'Ver solicitud de auditoría',
      ht: 'Gade demann odit la',
      ar: 'عرض طلب التدقيق',
    },
    appointment_requested: {
      title: {
        en: 'New appointment request',
        fr: 'Nouvelle demande de rendez-vous',
        es: 'Nueva solicitud de cita',
        ht: 'Nouvo demann randevou',
        ar: 'طلب موعد جديد',
      },
      body: {
        en: 'Hi %{recipientName},\n\n%{otherName} has requested an appointment for %{service} on %{when}. %{locationLine}Please reply to your OxSteed dashboard to review details.',
        fr: 'Bonjour %{recipientName},\n\n%{otherName} a demandé un rendez-vous pour %{service} le %{when}. %{locationLine}Veuillez consulter votre tableau de bord OxSteed pour revoir les détails.',
        es: 'Hola %{recipientName},\n\n%{otherName} ha solicitado una cita para %{service} el %{when}. %{locationLine}Revise su panel de OxSteed para confirmar los detalles.',
        ht: 'Bonjou %{recipientName},\n\n%{otherName} mande ou yon randevou pou %{service} sou %{when}. %{locationLine}Tanpri tcheke tablodbò OxSteed ou pou w revize detay yo.',
        ar: 'مرحبًا %{recipientName}،\n\n%{otherName} قد طلب موعدًا لـ%{service} في %{when}. %{locationLine}يرجى مراجعة لوحة التحكم في OxSteed لمتابعة التفاصيل.',
      },
    },
    appointment_confirmed: {
      title: {
        en: 'Appointment confirmed',
        fr: 'Rendez-vous confirmé',
        es: 'Cita confirmada',
        ht: 'Randevou konfime',
        ar: 'تم تأكيد الموعد',
      },
      body: {
        en: 'Hi %{recipientName},\n\nGreat news — your appointment on %{when} has been confirmed.',
        fr: 'Bonjour %{recipientName},\n\nBonne nouvelle — votre rendez-vous du %{when} a été confirmé.',
        es: 'Hola %{recipientName},\n\n¡Buenas noticias! Su cita del %{when} ha sido confirmada.',
        ht: 'Bonjou %{recipientName},\n\nBèl nouvèl — randevou ou nan %{when} lan konfime deja.',
        ar: 'مرحبًا %{recipientName}،\n\nأخبار جيدة — تم تأكيد موعدك في %{when}.',
      },
    },
    appointment_cancelled: {
      title: {
        en: 'Appointment cancelled',
        fr: 'Rendez-vous annulé',
        es: 'Cita cancelada',
        ht: 'Randevou anile',
        ar: 'تم إلغاء الموعد',
      },
      body: {
        en: 'Hi %{recipientName},\n\nThe appointment scheduled for %{when} has been cancelled.',
        fr: 'Bonjour %{recipientName},\n\nLe rendez-vous prévu le %{when} a été annulé.',
        es: 'Hola %{recipientName},\n\nLa cita prevista para %{when} ha sido cancelada.',
        ht: 'Bonjou %{recipientName},\n\nRandevou ki te pwograme pou %{when} lan anile.',
        ar: 'مرحبًا %{recipientName}،\n\nتم إلغاء الموعد المقرر في %{when}.',
      },
    },
    reminder_24h: {
      title: {
        en: 'Reminder: appointment tomorrow',
        fr: 'Rappel : votre rendez-vous demain',
        es: 'Recordatorio: cita mañana',
        ht: 'Rappel: randevou demen',
        ar: 'تذكير: موعدك غدًا',
      },
      body: {
        en: 'Hi %{recipientName},\n\nThis is a reminder: your appointment is tomorrow at %{when}.',
        fr: 'Bonjour %{recipientName},\n\nRappel : votre rendez-vous est prévu demain à %{when}.',
        es: 'Hola %{recipientName},\n\nRecordatorio: tu cita es mañana a las %{when}.',
        ht: 'Bonjou %{recipientName},\n\nSa se yon rapèl: randevou ou demen a %{when}.',
        ar: 'مرحبًا %{recipientName}،\n\nهذا تذكير: موعدك غدًا الساعة %{when}.',
      },
    },
    reminder_2h: {
      title: {
        en: 'Your appointment in 2 hours',
        fr: 'Votre rendez-vous dans 2 heures',
        es: 'Tu cita en 2 horas',
        ht: 'Randevou ou nan 2 èdtan',
        ar: 'موعدك بعد ساعتين',
      },
      body: {
        en: 'Hi %{recipientName},\n\nReminder — your appointment is about to start at %{when}.',
        fr: 'Bonjour %{recipientName},\n\nRappel — votre rendez-vous doit commencer à %{when}.',
        es: 'Hola %{recipientName},\n\nRecordatorio: tu cita comenzará a las %{when}.',
        ht: 'Bonjou %{recipientName},\n\nRappel — randevou ou ap kòmanse nan %{when}.',
        ar: 'مرحبًا %{recipientName}،\n\nتذكير — سيبدأ موعدك في %{when}.',
      },
    },
    reminder_same_day: {
      title: {
        en: 'Reminder: appointment today',
        fr: 'Rappel : rendez-vous aujourd\'hui',
        es: 'Recordatorio: cita hoy',
        ht: 'Rappel: randevou jodi a',
        ar: 'تذكير: موعدك اليوم',
      },
      body: {
        en: 'Hi %{recipientName},\n\nJust a reminder — your appointment is today at %{when}.',
        fr: 'Bonjour %{recipientName},\n\nSimple rappel — votre rendez-vous est aujourd\'hui à %{when}.',
        es: 'Hola %{recipientName},\n\nSolo un recordatorio: tu cita es hoy a las %{when}.',
        ht: 'Bonjou %{recipientName},\n\nRappel senp — randevou ou jodi a a %{when}.',
        ar: 'مرحبًا %{recipientName}،\n\nمجرد تذكير — موعدك اليوم في %{when}.',
      },
    },
    appointment_completed: {
      title: {
        en: 'Appointment completed',
        fr: 'Rendez-vous terminé',
        es: 'Cita completada',
        ht: 'Randevou fini',
        ar: 'تم اكتمال الموعد',
      },
      body: {
        en: 'Hi %{recipientName},\n\nYour appointment has been marked as complete.',
        fr: 'Bonjour %{recipientName},\n\nVotre rendez-vous a été marqué comme terminé.',
        es: 'Hola %{recipientName},\n\nTu cita se ha marcado como completada.',
        ht: 'Bonjou %{recipientName},\n\nYo make randevou ou kòm konplè.',
        ar: 'مرحبًا %{recipientName}،\n\nتم وضع علامة على موعدك كمكتمل.',
      },
    },
  },
  email_common: {
    notification_footer_prefix: {
      en: "You're receiving this because you have an OxSteed account.",
      fr: 'Vous recevez ce message parce que vous avez un compte OxSteed.',
      es: 'Recibes esto porque tienes una cuenta de OxSteed.',
      ht: 'Ou ap resevwa sa paske ou gen yon kont OxSteed.',
      ar: 'تتلقى هذا لأنك تمتلك حساب OxSteed.',
    },
    manage_notifications: {
      en: 'Manage notifications',
      fr: 'Gérer les notifications',
      es: 'Gestionar notificaciones',
      ht: 'Jere notifikasyon yo',
      ar: 'إدارة الإشعارات',
    },
    unsubscribe: {
      en: 'Unsubscribe',
      fr: "Se désabonner",
      es: 'Cancelar suscripción',
      ht: 'Dekonekte',
      ar: 'إلغاء الاشتراك',
  },
    no_account_footer: {
      en: 'You received this notification from OxSteed.',
      fr: 'Vous avez reçu cette notification de la part d\'OxSteed.',
      es: 'Has recibido esta notificación de OxSteed.',
      ht: 'Ou resevwa notifikasyon sa a nan men OxSteed.',
      ar: 'لقد تلقيت هذا الإشعار من OxSteed.',
    },
  },
};

const DEFAULT_LANG = 'en';
const ALLOWED = new Set(['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th']);

function normalizeLang(lang) {
  const parsed = String(lang || DEFAULT_LANG)
    .split(',')[0]
    .trim()
    .split(/[-_]/)[0]
    .toLowerCase();
  return ALLOWED.has(parsed) ? parsed : DEFAULT_LANG;
}

function resolve(entry, lang, fallback = '') {
  if (!entry) return fallback;
  if (typeof entry === 'string') {
    return entry;
  }
  if (!entry) return fallback;
  return entry[normalizeLang(lang)] || entry[DEFAULT_LANG] || fallback;
}

function translate(entry, lang, fallback) {
  return resolve(entry, lang, fallback);
}

// Backwards-compatible translator API.
// - t(key, lang, fallback): get a single translated scalar (e.g. 'title')
exports.t = (key, lang = DEFAULT_LANG, fallback = '') => resolve(T[key], lang, fallback);

// New helper for notification payloads with title/body pairs.
// S-19: optional params interpolate {placeholders} in the resolved copy.
function interpolatePlaceholders(text, params) {
  if (!text || !params) return text || '';
  return String(text).replace(/\{(\w+)\}/g, (m, key) =>
    params[key] === undefined || params[key] === null ? m : String(params[key])
  );
}

exports.tNotif = (key, lang = DEFAULT_LANG, params = null) => {
  const entry = T[key];
  if (!entry) return { title: '', body: '' };
  return {
    title: interpolatePlaceholders(resolve(entry.title, lang, ''), params),
    body: interpolatePlaceholders(resolve(entry.body, lang, ''), params),
  };
};

exports.tNotifEmail = (type, lang = DEFAULT_LANG) => {
  const button = EMAIL_TEMPLATES.button_text[type] || EMAIL_TEMPLATES.button_text.default;
  return {
    buttonText: translate(button, lang, translate(EMAIL_TEMPLATES.button_text.default, lang, 'View Dashboard')),
    footerPrefix: translate(EMAIL_TEMPLATES.email_common.notification_footer_prefix, lang, 'You are receiving this because you have an OxSteed account.'),
    manageNotificationsText: translate(EMAIL_TEMPLATES.email_common.manage_notifications, lang, 'Manage notifications'),
    unsubscribeText: translate(EMAIL_TEMPLATES.email_common.unsubscribe, lang, 'Unsubscribe'),
    footerFallbackText: translate(EMAIL_TEMPLATES.email_common.no_account_footer, lang, 'You received this notification from OxSteed.'),
  };
};

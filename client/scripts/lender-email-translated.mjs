/** Localized lender email copy for es, fr, ht, ar (en lives in lender-email-en.mjs). */
export const lenderEmailEs = {
  ctaDashboard: 'Abrir panel de prestamista',
  lifecycle: {
    lender_invite_sent: {
      title: 'Su invitación de prestamista OxSteed',
      eyebrow: 'PRESTAMISTA',
      intro: 'Un administrador aprobó y envió su invitación al espacio exclusivo de prestamista.',
    },
    lender_funds_confirmed: {
      title: 'Su financiación como prestamista está confirmada',
      eyebrow: 'PRESTAMISTA',
      intro: 'El interés comienza hoy. Revise su calendario de pagos en el panel de prestamista.',
    },
    lender_payout_released: {
      title: 'Se liberó un pago de prestamista',
      eyebrow: 'PRESTAMISTA',
      intro: 'Un pago programado se liberó a su cuenta bancaria vinculada tras la aprobación administrativa.',
    },
    lender_funding_failed: {
      title: 'No se completó la financiación como prestamista',
      eyebrow: 'PRESTAMISTA',
      intro: 'Un intento con tarjeta o ACH para su participación no se completó. Su reserva puede haberse liberado.',
      tone: 'warning',
    },
    lender_funding_disputed: {
      title: 'Disputa abierta sobre su financiación',
      eyebrow: 'PRESTAMISTA',
      intro: 'Se abrió una disputa de pago sobre su financiación. Los administradores de OxSteed revisan el compromiso.',
      tone: 'danger',
    },
    lender_funding_refunded: {
      title: 'Se reembolsó su financiación como prestamista',
      eyebrow: 'PRESTAMISTA',
      intro: 'Se aplicó un reembolso a su financiación. Los pagos programados de esta participación se cancelaron.',
      tone: 'warning',
    },
    lender_withdrawal_requested: {
      title: 'Aviso de retiro iniciado',
      eyebrow: 'PRESTAMISTA',
      intro: 'Su solicitud de retiro está en el periodo de aviso de 30 días antes de que los administradores puedan aprobar la liberación.',
    },
    lender_withdrawal_released: {
      title: 'Retiro liberado',
      eyebrow: 'PRESTAMISTA',
      intro: 'Su retiro fue aprobado por dos administradores y marcado como liberado.',
    },
    lender_raise_opened: {
      title: 'Un fondo de prestamista ya está abierto',
      eyebrow: 'PRESTAMISTA',
      intro: 'Un fondo que puede ver ya está abierto para financiación.',
    },
  },
  invite: {
    title: 'Su invitación privada de prestamista OxSteed',
    eyebrow: 'INVITACIÓN PRIVADA',
    preheader: 'Use su código de un solo uso para abrir el espacio exclusivo de prestamista.',
    intro: 'Le invitaron al sector de prestamista exclusivo de OxSteed.',
    codeLabel: 'CÓDIGO DE UN SOLO USO',
    bodyHtml: '<p>Ingrese este código en la página de invitación después de abrir el enlace de abajo.</p>',
    ctaLabel: 'Abrir su invitación',
    expiresNote: 'Vence {{expiresAt}}',
  },
};

export const lenderEmailFr = {
  ctaDashboard: 'Ouvrir le tableau de bord prêteur',
  lifecycle: {
    lender_invite_sent: {
      title: 'Votre invitation prêteur OxSteed',
      eyebrow: 'PRÊTEUR',
      intro: 'Un administrateur a approuvé et envoyé votre invitation à l’espace prêteur sur invitation.',
    },
    lender_funds_confirmed: {
      title: 'Votre financement prêteur est confirmé',
      eyebrow: 'PRÊTEUR',
      intro: 'Les intérêts courent à partir d’aujourd’hui. Consultez votre calendrier de versements sur le tableau de bord prêteur.',
    },
    lender_payout_released: {
      title: 'Un versement prêteur a été libéré',
      eyebrow: 'PRÊTEUR',
      intro: 'Un versement planifié a été libéré vers votre compte bancaire lié après approbation administrative.',
    },
    lender_funding_failed: {
      title: 'Le financement prêteur n’a pas pu aboutir',
      eyebrow: 'PRÊTEUR',
      intro: 'Une tentative carte ou ACH pour votre part n’a pas abouti. Votre réservation a peut-être été libérée.',
      tone: 'warning',
    },
    lender_funding_disputed: {
      title: 'Litige ouvert sur votre financement',
      eyebrow: 'PRÊTEUR',
      intro: 'Un litige de paiement a été ouvert sur votre financement. Les administrateurs OxSteed examinent l’engagement.',
      tone: 'danger',
    },
    lender_funding_refunded: {
      title: 'Votre financement prêteur a été remboursé',
      eyebrow: 'PRÊTEUR',
      intro: 'Un remboursement a été appliqué à votre financement. Les versements planifiés pour cette part ont été annulés.',
      tone: 'warning',
    },
    lender_withdrawal_requested: {
      title: 'Préavis de retrait commencé',
      eyebrow: 'PRÊTEUR',
      intro: 'Votre demande de retrait est en période de préavis de 30 jours avant que les administrateurs puissent approuver la libération.',
    },
    lender_withdrawal_released: {
      title: 'Retrait libéré',
      eyebrow: 'PRÊTEUR',
      intro: 'Votre retrait a été approuvé par deux administrateurs et marqué comme libéré.',
    },
    lender_raise_opened: {
      title: 'Une levée prêteur est maintenant ouverte',
      eyebrow: 'PRÊTEUR',
      intro: 'Une levée que vous pouvez consulter est maintenant ouverte au financement.',
    },
  },
  invite: {
    title: 'Votre invitation privée prêteur OxSteed',
    eyebrow: 'INVITATION PRIVÉE',
    preheader: 'Utilisez votre code à usage unique pour ouvrir l’espace prêteur sur invitation.',
    intro: 'Vous avez été invité au secteur prêteur sur invitation d’OxSteed.',
    codeLabel: 'CODE À USAGE UNIQUE',
    bodyHtml: '<p>Saisissez ce code sur la page d’invitation après avoir ouvert le lien ci-dessous.</p>',
    ctaLabel: 'Ouvrir votre invitation',
    expiresNote: 'Expire {{expiresAt}}',
  },
};

export const lenderEmailHt = {
  ctaDashboard: 'Louv tablo de bord Prête',
  lifecycle: {
    lender_invite_sent: {
      title: 'Envitasyon Prête OxSteed ou',
      eyebrow: 'PRÊTE',
      intro: 'Yon administratè apwouve epi voye envitasyon ou nan espas Prête a.',
    },
    lender_funds_confirmed: {
      title: 'Finansman Prête ou konfime',
      eyebrow: 'PRÊTE',
      intro: 'Enterè kòmanse depi jodi a. Gade kalandriye peman ou sou tablo de bord Prête a.',
    },
    lender_payout_released: {
      title: 'Yo lage yon peman Prête',
      eyebrow: 'PRÊTE',
      intro: 'Yo lage yon peman pwograme nan kont labank ou apre apwobasyon administratè.',
    },
    lender_funding_failed: {
      title: 'Finansman Prête pa t fini',
      eyebrow: 'PRÊTE',
      intro: 'Yon eseye kat oswa ACH pou pati ou pa t reyisi. Rezèvasyon ou ka lage.',
      tone: 'warning',
    },
    lender_funding_disputed: {
      title: 'Dispit sou finansman ou louvri',
      eyebrow: 'PRÊTE',
      intro: 'Yo louvri yon dispit peman sou finansman ou. Administratè OxSteed ap revize angajman an.',
      tone: 'danger',
    },
    lender_funding_refunded: {
      title: 'Yo ranbouse finansman Prête ou',
      eyebrow: 'PRÊTE',
      intro: 'Yo aplike yon ranbousman sou finansman ou. Peman pwograme pou pati sa a anile.',
      tone: 'warning',
    },
    lender_withdrawal_requested: {
      title: 'Avi retrè kòmanse',
      eyebrow: 'PRÊTE',
      intro: 'Demann retrè ou nan peryòd avi 30 jou anvan administratè ka apwouve lage.',
    },
    lender_withdrawal_released: {
      title: 'Retrè lage',
      eyebrow: 'PRÊTE',
      intro: 'Administratè apwouve retrè ou epi make li kòm lage.',
    },
    lender_raise_opened: {
      title: 'Yon leve Prête louvri kounye a',
      eyebrow: 'PRÊTE',
      intro: 'Yon leve ou ka gade louvri pou finansman.',
    },
  },
  invite: {
    title: 'Envitasyon prive Prête OxSteed ou',
    eyebrow: 'ENVITASYON PRIVE',
    preheader: 'Sèvi ak kòd yon sèl fwa ou pou ouvri espas Prête a.',
    intro: 'Yo envite ou nan sektè Prête sou envitasyon OxSteed.',
    codeLabel: 'KÒD YON SÈL FWA',
    bodyHtml: '<p>Antre kòd sa a sou paj envitasyon an apre ou louvri lyen anba a.</p>',
    ctaLabel: 'Louv envitasyon ou',
    expiresNote: 'Ekspire {{expiresAt}}',
  },
};

export const lenderEmailAr = {
  ctaDashboard: 'فتح لوحة المُقرِض',
  lifecycle: {
    lender_invite_sent: {
      title: 'دعوة المُقرِض إلى OxSteed',
      eyebrow: 'مُقرِض',
      intro: 'وافق المسؤول وأرسل دعوتك إلى مساحة المُقرِض الخاصة.',
    },
    lender_funds_confirmed: {
      title: 'تم تأكيد تمويلك كمُقرِض',
      eyebrow: 'مُقرِض',
      intro: 'تبدأ الفائدة من اليوم. راجع جدول المدفوعات في لوحة المُقرِض.',
    },
    lender_payout_released: {
      title: 'تم تحرير دفعة مُقرِض',
      eyebrow: 'مُقرِض',
      intro: 'حُررت دفعة مجدولة إلى حسابك البنكي بعد موافقة المسؤولين.',
    },
    lender_funding_failed: {
      title: 'تعذر إكمال التمويل كمُقرِض',
      eyebrow: 'مُقرِض',
      intro: 'لم تكتمل محاولة بطاقة أو ACH لحصتك. ربما تم إلغاء الحجز.',
      tone: 'warning',
    },
    lender_funding_disputed: {
      title: 'فُتح نزاع على تمويلك',
      eyebrow: 'مُقرِض',
      intro: 'فُتح نزاع دفع على تمويلك. يراجع مسؤولو OxSteed الالتزام.',
      tone: 'danger',
    },
    lender_funding_refunded: {
      title: 'تم رد تمويل المُقرِض',
      eyebrow: 'مُقرِض',
      intro: 'طُبق رد على تمويلك. أُلغيت المدفوعات المجدولة لهذه الحصة.',
      tone: 'warning',
    },
    lender_withdrawal_requested: {
      title: 'بدأ إشعار السحب',
      eyebrow: 'مُقرِض',
      intro: 'طلب السحب في فترة إشعار 30 يومًا قبل أن يوافق المسؤولون على التحرير.',
    },
    lender_withdrawal_released: {
      title: 'تم تحرير السحب',
      eyebrow: 'مُقرِض',
      intro: 'وافق مسؤولان على السحب وتم وضع علامة مُحرر.',
    },
    lender_raise_opened: {
      title: 'طرح مُقرِض مفتوح الآن',
      eyebrow: 'مُقرِض',
      intro: 'طرح يمكنك عرضه مفتوح الآن للتمويل.',
    },
  },
  invite: {
    title: 'دعوتك الخاصة كمُقرِض في OxSteed',
    eyebrow: 'دعوة خاصة',
    preheader: 'استخدم الرمز لمرة واحدة لفتح مساحة المُقرِض.',
    intro: 'دُعيت إلى قطاع المُقرِض في OxSteed.',
    codeLabel: 'رمز لمرة واحدة',
    bodyHtml: '<p>أدخل هذا الرمز في صفحة الدعوة بعد فتح الرابط أدناه.</p>',
    ctaLabel: 'فتح دعوتك',
    expiresNote: 'تنتهي {{expiresAt}}',
  },
};
// S-19: staff notification templates in the five app languages.
// Invite / removal / resend / withdraw / rehire / career-hired notices
// used to be English server strings with raw role codes ("as a manager").
// They are now type + params: the title/body below interpolate
// {businessName}, {openingTitle} and {role}, where {role} is the
// localized display name from staffRoleName().
//
// Placeholders use the {name} convention; tNotif(type, lang, params)
// in utils/i18n.js performs the interpolation.

'use strict';

const staffRoleNames = {
  owner: {
    en: 'owner', es: 'propietario', fr: 'propriétaire', ht: 'pwopriyetè', ar: 'مالك',
  },
  manager: {
    en: 'manager', es: 'gerente', fr: 'responsable', ht: 'manadjè', ar: 'مدير',
  },
  representative: {
    en: 'representative', es: 'representante', fr: 'représentant', ht: 'reprezantan', ar: 'ممثل',
  },
  employee: {
    en: 'employee', es: 'empleado', fr: 'employé', ht: 'anplwaye', ar: 'موظف',
  },
  support_agent: {
    en: 'support agent', es: 'agente de soporte', fr: 'agent de support', ht: 'ajan sipò', ar: 'وكيل دعم',
  },
};

function staffRoleName(role, lang = 'en') {
  const entry = staffRoleNames[String(role || '').toLowerCase()];
  if (!entry) return String(role || '');
  return entry[lang] || entry.en;
}

const staffNotifications = {
  member_invite: {
    title: {
      en: 'You have been invited to join {businessName}',
      es: 'Te han invitado a unirte a {businessName}',
      fr: 'Vous avez été invité à rejoindre {businessName}',
      ht: 'Yo envite ou pou rantre nan {businessName}',
      ar: 'تمت دعوتك للانضمام إلى {businessName}',
    },
    body: {
      en: 'You have been invited to join "{businessName}" as a {role}.',
      es: 'Te han invitado a unirte a "{businessName}" como {role}.',
      fr: 'Vous avez été invité à rejoindre « {businessName} » en tant que {role}.',
      ht: 'Yo envite ou pou rantre nan "{businessName}" kòm {role}.',
      ar: 'تمت دعوتك للانضمام إلى "{businessName}" بصفة {role}.',
    },
  },
  member_invite_resent: {
    title: {
      en: 'Invitation resent from {businessName}',
      es: 'Invitación reenviada de {businessName}',
      fr: 'Invitation renvoyée par {businessName}',
      ht: 'Envitasyon voye ankò soti nan {businessName}',
      ar: 'تمت إعادة إرسال الدعوة من {businessName}',
    },
    body: {
      en: 'Your invitation to join "{businessName}" as a {role} has been resent.',
      es: 'Tu invitación para unirte a "{businessName}" como {role} ha sido reenviada.',
      fr: 'Votre invitation à rejoindre « {businessName} » en tant que {role} a été renvoyée.',
      ht: 'Envitasyon ou pou rantre nan "{businessName}" kòm {role} voye ankò.',
      ar: 'تمت إعادة إرسال دعوتك للانضمام إلى "{businessName}" بصفة {role}.',
    },
  },
  member_invite_withdrawn: {
    title: {
      en: 'Invitation withdrawn by {businessName}',
      es: 'Invitación retirada por {businessName}',
      fr: 'Invitation retirée par {businessName}',
      ht: 'Envitasyon anile pa {businessName}',
      ar: 'تم سحب الدعوة من {businessName}',
    },
    body: {
      en: 'Your invitation to join "{businessName}" as a {role} was withdrawn before you accepted it.',
      es: 'Tu invitación para unirte a "{businessName}" como {role} fue retirada antes de que la aceptaras.',
      fr: 'Votre invitation à rejoindre « {businessName} » en tant que {role} a été retirée avant que vous l’acceptiez.',
      ht: 'Envitasyon ou pou rantre nan "{businessName}" kòm {role} anile anvan ou te aksepte li.',
      ar: 'تم سحب دعوتك للانضمام إلى "{businessName}" بصفة {role} قبل قبولها.',
    },
  },
  member_removed: {
    title: {
      en: 'Removed from {businessName}',
      es: 'Eliminado de {businessName}',
      fr: 'Retiré de {businessName}',
      ht: 'Yo retire ou nan {businessName}',
      ar: 'تمت إزالتك من {businessName}',
    },
    // G6 R39: the moved-work summary rides in the template itself. Callers
    // used to append it to the English body, but template-wins rendering
    // discarded that body, so the removed member never saw the counts.
    // Every member_removed caller passes tasks/bookings/appointments/jobs.
    body: {
      en: 'You have been removed as a {role} from "{businessName}". Your open work moved: {tasks} tasks, {bookings} bookings, {appointments} appointments, {jobs} jobs.',
      es: 'Has sido eliminado como {role} de "{businessName}". Tu trabajo abierto se reasignó: {tasks} tareas, {bookings} reservas, {appointments} citas, {jobs} trabajos.',
      fr: 'Vous avez été retiré en tant que {role} de « {businessName} ». Votre travail en cours a été réattribué : {tasks} tâches, {bookings} réservations, {appointments} rendez-vous, {jobs} missions.',
      ht: 'Yo retire ou kòm {role} nan "{businessName}". Travay ou ki te louvri yo deplase: {tasks} tach, {bookings} rezèvasyon, {appointments} randevou, {jobs} djòb.',
      ar: 'تمت إزالتك بصفة {role} من "{businessName}". تم نقل عملك المفتوح: {tasks} مهام، {bookings} حجوزات، {appointments} مواعيد، {jobs} أعمال.',
    },
  },
  member_rehired: {
    title: {
      en: 'Welcome back to {businessName}',
      es: 'Bienvenido de nuevo a {businessName}',
      fr: 'Bon retour à {businessName}',
      ht: 'Byenveni tounen nan {businessName}',
      ar: 'مرحبًا بعودتك إلى {businessName}',
    },
    body: {
      en: 'You have been rehired at "{businessName}" as a {role}.',
      es: 'Has sido recontratado en "{businessName}" como {role}.',
      fr: 'Vous avez été réembauché à « {businessName} » en tant que {role}.',
      ht: 'Yo anboche ou ankò nan "{businessName}" kòm {role}.',
      ar: 'تمت إعادة توظيفك في "{businessName}" بصفة {role}.',
    },
  },
  // Slice B BT-10: a rehire is an invitation the person must accept, not
  // an automatic restore. The owner-approval notice goes out when the
  // owner clears a rehire they had blocked by removing the person.
  member_rehire_invite: {
    title: {
      en: 'You have been invited back to {businessName}',
      es: 'Te han invitado a volver a {businessName}',
      fr: 'Vous avez été invité à revenir à {businessName}',
      ht: 'Yo envite ou pou retounen nan {businessName}',
      ar: 'تمت دعوتك للعودة إلى {businessName}',
    },
    body: {
      en: 'You have been invited back to "{businessName}" as a {role}. Accept the invitation to rejoin.',
      es: 'Te han invitado a volver a "{businessName}" como {role}. Acepta la invitación para reincorporarte.',
      fr: 'Vous avez été invité à revenir à « {businessName} » en tant que {role}. Acceptez l’invitation pour revenir.',
      ht: 'Yo envite ou pou retounen nan "{businessName}" kòm {role}. Aksepte envitasyon an pou rantre ankò.',
      ar: 'تمت دعوتك للعودة إلى "{businessName}" بصفة {role}. اقبل الدعوة للانضمام مجددًا.',
    },
  },
  member_rehire_approved: {
    title: {
      en: 'Your return to {businessName} was approved',
      es: 'Tu regreso a {businessName} fue aprobado',
      fr: 'Votre retour à {businessName} a été approuvé',
      ht: 'Retou ou nan {businessName} apwouve',
      ar: 'تمت الموافقة على عودتك إلى {businessName}',
    },
    body: {
      en: 'The owner approved your return to "{businessName}". Accept your invitation to rejoin as a {role}.',
      es: 'El propietario aprobó tu regreso a "{businessName}". Acepta tu invitación para reincorporarte como {role}.',
      fr: 'Le propriétaire a approuvé votre retour à « {businessName} ». Acceptez votre invitation pour revenir en tant que {role}.',
      ht: 'Pwopriyetè a apwouve retou ou nan "{businessName}". Aksepte envitasyon ou pou rantre ankò kòm {role}.',
      ar: 'وافق المالك على عودتك إلى "{businessName}". اقبل دعوتك للانضمام مجددًا بصفة {role}.',
    },
  },
  // Batch E (296, G5-33): one notice covers a role change and a
  // permission-override change; {role} is the member's role after
  // the change.
  member_role_changed: {
    title: {
      en: 'Access changed at {businessName}',
      es: 'Acceso cambiado en {businessName}',
      fr: 'Accès modifié chez {businessName}',
      ht: 'Aksè chanje nan {businessName}',
      ar: 'تم تغيير الوصول في {businessName}',
    },
    body: {
      en: 'Your role or permissions at "{businessName}" changed. Your role is now {role}.',
      es: 'Tu rol o tus permisos en "{businessName}" cambiaron. Tu rol ahora es {role}.',
      fr: 'Votre rôle ou vos autorisations chez « {businessName} » ont changé. Votre rôle est désormais {role}.',
      ht: 'Wòl ou oswa otorizasyon ou nan "{businessName}" chanje. Wòl ou kounye a se {role}.',
      ar: 'تغيّر دورك أو أذوناتك في "{businessName}". دورك الآن هو {role}.',
    },
  },
  // Batch E (296, G5-8): pre-expiry warning sent when an owner
  // schedules an access end date; {expiresAt} is the scheduled end.
  membership_expiring: {
    title: {
      en: 'Access to {businessName} ends soon',
      es: 'Tu acceso a {businessName} termina pronto',
      fr: 'Votre accès à {businessName} se termine bientôt',
      ht: 'Aksè ou nan {businessName} ap fini byento',
      ar: 'سينتهي وصولك إلى {businessName} قريبًا',
    },
    body: {
      en: 'Your access to "{businessName}" as a {role} ends on {expiresAt}.',
      es: 'Tu acceso a "{businessName}" como {role} termina el {expiresAt}.',
      fr: 'Votre accès à « {businessName} » en tant que {role} se termine le {expiresAt}.',
      ht: 'Aksè ou nan "{businessName}" kòm {role} fini nan dat {expiresAt}.',
      ar: 'سينتهي وصولك إلى "{businessName}" بصفة {role} في {expiresAt}.',
    },
  },
  // D-1866 (G5-R35): clearing a scheduled end date tells the member
  // their access no longer ends.
  membership_expiry_cleared: {
    title: {
      en: 'Your access to {businessName} no longer ends',
      es: 'Tu acceso a {businessName} ya no termina',
      fr: 'Votre accès à {businessName} ne se termine plus',
      ht: 'Aksè ou nan {businessName} pa ap fini ankò',
      ar: 'لم يعد وصولك إلى {businessName} ينتهي',
    },
    body: {
      en: 'The scheduled end date for your access to "{businessName}" as a {role} was cleared.',
      es: 'La fecha de finalización programada de tu acceso a "{businessName}" como {role} fue eliminada.',
      fr: 'La date de fin prévue de votre accès à « {businessName} » en tant que {role} a été annulée.',
      ht: 'Dat fen yo te pwograme pou aksè ou nan "{businessName}" kòm {role} anile.',
      ar: 'تم إلغاء تاريخ الانتهاء المجدول لوصولك إلى "{businessName}" بصفة {role}.',
    },
  },
  career_hired: {
    title: {
      en: 'You were hired at {businessName}',
      es: 'Fuiste contratado en {businessName}',
      fr: 'Vous avez été embauché à {businessName}',
      ht: 'Yo anboche ou nan {businessName}',
      ar: 'تم توظيفك في {businessName}',
    },
    body: {
      en: 'Your application for {openingTitle} is now hired as {role}.',
      es: 'Tu solicitud para {openingTitle} ahora está contratada como {role}.',
      fr: 'Votre candidature pour {openingTitle} est désormais embauchée en tant que {role}.',
      ht: 'Aplikasyon ou pou {openingTitle} anboche kounye a kòm {role}.',
      ar: 'تم قبول طلبك لـ {openingTitle} بصفة {role}.',
    },
  },
  // S-19: schedule publishing and time-off decisions.
  crew_shift_published: {
    title: {
      en: 'New shifts published', es: 'Nuevos turnos publicados', fr: 'Nouveaux quarts publiés',
      ht: 'Nouvo orè travay pibliye', ar: 'تم نشر نوبات جديدة',
    },
    body: {
      en: '{count} shift(s) at {businessName}. First: {shiftLabel}.',
      es: '{count} turno(s) en {businessName}. Primero: {shiftLabel}.',
      fr: '{count} quart(s) chez {businessName}. Premier : {shiftLabel}.',
      ht: '{count} orè travay nan {businessName}. Premye a: {shiftLabel}.',
      ar: '{count} نوبة في {businessName}. الأولى: {shiftLabel}.',
    },
  },
  // G5-13 (279): a published shift is edited or cancelled. The
  // change type ('edited'/'deleted') rides in data.params, not the
  // body, so all five locales keep the same placeholders.
  crew_shift_changed: {
    title: {
      en: 'Your shift changed', es: 'Tu turno cambió', fr: 'Votre quart a changé',
      ht: 'Orè travay ou chanje', ar: 'تم تغيير نوبتك',
    },
    body: {
      en: 'Your shift at {businessName} changed. {shiftLabel}.',
      es: 'Tu turno en {businessName} cambió. {shiftLabel}.',
      fr: 'Votre quart chez {businessName} a changé. {shiftLabel}.',
      ht: 'Orè travay ou nan {businessName} chanje. {shiftLabel}.',
      ar: 'تم تغيير نوبتك في {businessName}. {shiftLabel}.',
    },
  },
  time_off_decided: {
    title: {
      en: 'Time-off request {decision}', es: 'Solicitud de tiempo libre {decision}', fr: 'Demande de congé {decision}',
      ht: 'Demann konje {decision}', ar: 'طلب الإجازة {decision}',
    },
    body: {
      en: 'Your request for {startDate} to {endDate} was {decision}.',
      es: 'Tu solicitud del {startDate} al {endDate} fue {decision}.',
      fr: 'Votre demande du {startDate} au {endDate} a été {decision}.',
      ht: 'Demann ou pou {startDate} rive {endDate} te {decision}.',
      ar: 'طلبك من {startDate} إلى {endDate} {decision}.',
    },
  },
};

const staffDecisionNames = {
  approved: { en: 'approved', es: 'aprobada', fr: 'approuvée', ht: 'apwouve', ar: 'تمت الموافقة عليه' },
  denied: { en: 'declined', es: 'rechazada', fr: 'refusée', ht: 'refize', ar: 'تم رفضه' },
  // G15-A7 (D-904): dispute and escalation decisions resolve rather
  // than approve, so the outcome word localizes through the same table.
  resolved: { en: 'resolved', es: 'resuelta', fr: 'résolue', ht: 'rezoud', ar: 'تمت تسويتها' },
};
function staffDecisionName(decision, lang = 'en') {
  const entry = staffDecisionNames[String(decision || '').toLowerCase()];
  if (!entry) return String(decision || '');
  return entry[lang] || entry.en;
}

// Slice 6h (790, D-870): the resolution notice names the outcome and
// the next step in one localized phrase, interpolated through
// data.params.outcome (the S-19 shape). A decline states the reason
// lives on the order; a replacement points at tracking; a refund
// points at the order for the issued refund.
const returnOutcomeNames = {
  declined: {
    en: 'declined. The supplier gave a reason — open your order to see it and what happens next.',
    es: 'rechazada. El proveedor indicó un motivo: abre tu pedido para verlo y conocer los próximos pasos.',
    fr: 'refusé. Le fournisseur a indiqué un motif : ouvrez votre commande pour le voir et connaître la suite.',
    ht: 'refize. Founisè a te bay yon rezon — louvri kòmand ou a pou wè l ak sa k ap pase apre.',
    ar: 'مرفوض. ذكر المورّد سبباً — افتح طلبك لعرضه ومعرفة ما سيحدث بعد ذلك.',
  },
  // G15-B3 (D-906): the approval and receipt notices reuse the
  // supplier_return_resolved type, so both outcomes need a phrase.
  approved: {
    en: 'approved. Ship the item back — open your order for the return address and next steps.',
    es: 'aprobada. Envía el artículo de vuelta: abre tu pedido para ver la dirección de devolución y los próximos pasos.',
    fr: 'approuvé. Renvoyez l’article : ouvrez votre commande pour l’adresse de retour et la suite.',
    ht: 'apwouve. Voye atik la tounen — louvri kòmand ou a pou adrès retou a ak sa k ap pase apre.',
    ar: 'تمت الموافقة عليه. أعد شحن المنتج — افتح طلبك لعرض عنوان الإرجاع والخطوات التالية.',
  },
  received: {
    en: 'received. The supplier has your item — open your order to see what happens next.',
    es: 'recibida. El proveedor ya tiene tu artículo: abre tu pedido para ver qué sigue.',
    fr: 'reçu. Le fournisseur a votre article : ouvrez votre commande pour voir la suite.',
    ht: 'resevwa. Founisè a gen atik ou a — louvri kòmand ou a pou wè sa k ap pase apre.',
    ar: 'تم استلامها. المورّد لديه منتجك — افتح طلبك لعرض ما سيحدث بعد ذلك.',
  },
  replacement_shipped: {
    en: 'resolved with a replacement. Your replacement is on its way — open your order to track it.',
    es: 'resuelta con un reemplazo. Tu reemplazo está en camino: abre tu pedido para seguirlo.',
    fr: 'résolu avec un remplacement. Votre remplacement est en route : ouvrez votre commande pour le suivre.',
    ht: 'rezoud ak yon ranplasman. Ranplasman ou an sou wout — louvri kòmand ou a pou swiv li.',
    ar: 'تمت معالجته ببديل. البديل في الطريق — افتح طلبك لتتبعه.',
  },
  refunded: {
    en: 'resolved with a refund. The refund was issued — open your order to see it.',
    es: 'resuelta con un reembolso. El reembolso fue emitido: abre tu pedido para verlo.',
    fr: 'résolu avec un remboursement. Le remboursement a été émis : ouvrez votre commande pour le voir.',
    ht: 'rezoud ak yon ranbousman. Ranbousman an te emèt — louvri kòmand ou a pou wè l.',
    ar: 'تمت معالجته باسترداد. تم إصدار المبلغ المسترد — افتح طلبك لعرضه.',
  },
};
function returnOutcomeName(outcome, lang = 'en') {
  const entry = returnOutcomeNames[String(outcome || '').toLowerCase()];
  if (!entry) return String(outcome || '');
  return entry[lang] || entry.en;
}

module.exports = { staffNotifications, staffRoleNames, staffRoleName, staffDecisionName, returnOutcomeName };

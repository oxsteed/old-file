'use strict';

// Slice E (S-C2, D-1877): fallback title templates for the 60 catalog
// notification types that resolve to an empty title via tNotif(type, 'en')
// and whose callers pass a static or generic title. Body is empty in all
// five languages on purpose: sendNotification keeps the caller's body when
// the template body is empty, so adding these templates changes nothing for
// existing callers. English titles copy the caller title verbatim (including
// the pre-existing em dash in job_completed) so the template title shadowing
// the caller title is a no-op; the other four locales translate that same
// wording. The 37 types whose callers pass dynamic titles (interpolated
// names, references, amounts, copy.title, or a caller-supplied subject)
// deliberately have no entry here: a generic template would shadow the
// specific caller title. No type is removed: all 97 have live callers.

const t = (en, es, fr, ht, ar) => ({ en, es, fr, ht, ar });
const empty = t('', '', '', '', '');

exports.groups56SliceENotifications = {
  bid_reconfirmed: {
    title: t('A helper reconfirmed their bid', 'Un ayudante reconfirmó su oferta', 'Un aide a reconfirmé son offre', 'Yon edè rekonfime òf li a', 'أعاد مساعد تأكيد عرضه'),
    body: empty,
  },
  consulting_inquiry_assigned: {
    title: t('New consulting inquiry for you', 'Nueva consulta de consultoría para ti', 'Nouvelle demande de conseil pour vous', 'Nouvo demann konsiltasyon pou ou', 'استفسار استشاري جديد لك'),
    body: empty,
  },
  direct_crew_booking: {
    title: t('New Direct booking assigned', 'Nueva reserva Directa asignada', 'Nouvelle réservation directe attribuée', 'Nouvo rezervasyon Dirèk yo ba ou', 'تم تعيين حجز مباشر جديد'),
    body: empty,
  },
  job_change_order_applied: {
    title: t('Change order applied', 'Orden de cambio aplicada', 'Ordre de modification appliqué', 'Lòd chanjman an aplike', 'تم تطبيق أمر التغيير'),
    body: empty,
  },
  job_completed: {
    // English title is the caller wording verbatim (pre-existing copy).
    title: t('Job Complete — Leave a Review', 'Trabajo completado: deja una reseña', 'Mission terminée : laissez un avis', 'Travay la fini: kite yon revizyon', 'اكتملت المهمة: اترك تقييمًا'),
    body: empty,
  },
  job_matched: {
    title: t('New Job Match', 'Nueva coincidencia de trabajo', 'Nouvelle offre correspondante', 'Nouvo travay ki koresponn', 'مطابقة مهمة جديدة'),
    body: empty,
  },
  job_updated_reconfirm: {
    title: t('A job you bid on changed', 'Un trabajo al que ofertaste cambió', 'Une mission sur laquelle vous avez enchéri a changé', 'Yon travay ou te fè òf pou li chanje', 'تغيّرت مهمة قدّمت عليها عرضًا'),
    body: empty,
  },
  lead_accepted: {
    title: t('Quote Accepted', 'Cotización aceptada', 'Devis accepté', 'Devi a aksepte', 'تم قبول عرض السعر'),
    body: empty,
  },
  lead_received: {
    title: t('New Service Request', 'Nueva solicitud de servicio', 'Nouvelle demande de service', 'Nouvo demann sèvis', 'طلب خدمة جديد'),
    body: empty,
  },
  lead_rejected: {
    title: t('Request Update', 'Actualización de solicitud', 'Mise à jour de la demande', 'Mizajou demann', 'تحديث الطلب'),
    body: empty,
  },
  quote_received: {
    title: t('New Quote Received', 'Nueva cotización recibida', 'Nouveau devis reçu', 'Nouvo devi resevwa', 'تم استلام عرض سعر جديد'),
    body: empty,
  },
  staff_document_expiring: {
    title: t('Staff document expiring', 'Documento del personal por vencer', 'Document du personnel bientôt expiré', 'Dokiman anplwaye a ap ekspire', 'مستند موظف على وشك الانتهاء'),
    body: empty,
  },
  staff_time_entry_closeout_failed: {
    title: t('Automatic punch closeout failed', 'Falló el cierre automático de fichaje', 'Échec de la clôture automatique des pointages', 'Fèmen otomatik pwench la echwe', 'فشل الإغلاق التلقائي لتسجيل الحضور'),
    body: empty,
  },
  staff_time_entry_missing_punch: {
    title: t('A published shift was never punched', 'Un turno publicado nunca se fichó', 'Un poste publié n’a jamais été pointé', 'Yo pa janm pwench yon chanjman yo te pibliye', 'لم يتم تسجيل وردية منشورة أبدًا'),
    body: empty,
  },
  staff_time_entry_system_closed: {
    title: t('A forgotten punch was closed automatically', 'Un fichaje olvidado se cerró automáticamente', 'Un pointage oublié a été clôturé automatiquement', 'Yo fèmen yon pwench yo te bliye otomatikman', 'تم إغلاق تسجيل حضور منسي تلقائيًا'),
    body: empty,
  },
  payment_received: {
    title: t('You got paid', 'Recibiste un pago', 'Vous avez été payé', 'Ou resevwa yon peman', 'تم الدفع لك'),
    body: empty,
  },
  food_restaurant_message: {
    title: t('New restaurant message', 'Nuevo mensaje del restaurante', 'Nouveau message du restaurant', 'Nouvo mesaj restoran', 'رسالة جديدة من المطعم'),
    body: empty,
  },
  appointment_no_show: {
    title: t('Appointment marked as no-show', 'Cita marcada como ausencia', 'Rendez-vous marqué absent', 'Randevou a make kòm absan', 'تم وضع علامة عدم الحضور على الموعد'),
    body: empty,
  },
  media_like: {
    title: t('Someone liked your OxSteed Media post', 'A alguien le gustó tu publicación de OxSteed Media', 'Quelqu’un a aimé votre publication OxSteed Media', 'Yon moun renmen piblikasyon OxSteed Media ou a', 'أعجب شخص ما بمنشورك على OxSteed Media'),
    body: empty,
  },
  media_moderation: {
    title: t('Your post is on hold for review', 'Tu publicación está en espera de revisión', 'Votre publication est en attente de révision', 'Piblikasyon ou a an atant pou revizyon', 'منشورك قيد المراجعة'),
    body: empty,
  },
  media_reply: {
    title: t('New reply on your OxSteed Media post', 'Nueva respuesta en tu publicación de OxSteed Media', 'Nouvelle réponse sur votre publication OxSteed Media', 'Nouvo repons sou piblikasyon OxSteed Media ou a', 'رد جديد على منشورك في OxSteed Media'),
    body: empty,
  },
  restaurant_erasure_requested: {
    title: t('A data erasure request needs review', 'Una solicitud de borrado de datos necesita revisión', 'Une demande d’effacement de données attend une révision', 'Yon demann efase done bezwen revizyon', 'طلب مسح بيانات يحتاج إلى مراجعة'),
    body: empty,
  },
  enforcement_appeal_submitted: {
    title: t('New Enforcement Appeal', 'Nueva apelación de cumplimiento', 'Nouvel appel d’application', 'Nouvo apèl aplikasyon', 'طعن جديد في التنفيذ'),
    body: empty,
  },
  dispute_opened: {
    title: t('New Dispute Opened', 'Nueva disputa abierta', 'Nouveau litige ouvert', 'Nouvo dispit louvri', 'تم فتح نزاع جديد'),
    body: empty,
  },
  new_review: {
    title: t('You received a new review', 'Recibiste una nueva reseña', 'Vous avez reçu un nouvel avis', 'Ou resevwa yon nouvo revizyon', 'تلقيت تقييمًا جديدًا'),
    body: empty,
  },
  report_resolved: {
    title: t('Review Report Resolution', 'Resolución de reporte de reseña', 'Résolution du signalement d’avis', 'Rezolisyon rapò revizyon', 'حل بلاغ التقييم'),
    body: empty,
  },
  review_received: {
    title: t('New Review', 'Nueva reseña', 'Nouvel avis', 'Nouvo revizyon', 'تقييم جديد'),
    body: empty,
  },
  review_reported: {
    title: t('Review Reported for Moderation', 'Reseña reportada para moderación', 'Avis signalé pour modération', 'Revizyon yo rapòte pou moderasyon', 'تم الإبلاغ عن التقييم للمراجعة'),
    body: empty,
  },
  review_warning: {
    title: t('Review Content Warning', 'Advertencia de contenido de reseña', 'Avertissement sur le contenu d’un avis', 'Avètisman sou kontni revizyon', 'تحذير بشأن محتوى التقييم'),
    body: empty,
  },
  support_sla_breach: {
    title: t('Support ticket SLA breached', 'SLA de ticket de soporte incumplido', 'SLA du ticket de support dépassé', 'SLA tikè sipò a depase', 'تم تجاوز اتفاقية مستوى الخدمة لتذكرة الدعم'),
    body: empty,
  },
  support_conversation_sla_breach: {
    title: t('Support conversation SLA breached', 'SLA de conversación de soporte incumplido', 'SLA de la conversation de support dépassé', 'SLA konvèsasyon sipò a depase', 'تم تجاوز اتفاقية مستوى الخدمة لمحادثة الدعم'),
    body: empty,
  },
  'admin:account_change': {
    title: t('Your Account Was Modified', 'Tu cuenta fue modificada', 'Votre compte a été modifié', 'Yo modifye kont ou a', 'تم تعديل حسابك'),
    body: empty,
  },
  super_admin_lifecycle: {
    // ADMIN-A3 (D-1969): one type covers create, promote, demote,
    // disable, enable, restore, break-glass, and pending-request
    // notices, so the template title stays generic and the caller body
    // carries the specifics. The old title claimed a creation for every
    // event, including a disable.
    title: t('Admin account change', 'Cambio en una cuenta de administrador', "Changement de compte d'administrateur", 'Chanjman kont administratè', 'تغيير في حساب مشرف'),
    body: empty,
  },
  // G18-B8 (D-1957): ordinary grant create/revoke notices to the grantee.
  admin_permission_grant_created: {
    title: t('Admin permission grant added', 'Permiso de administrador añadido', 'Autorisation d’administrateur ajoutée', 'Pèmisyon administratè ajoute', 'تمت إضافة إذن مشرف'),
    body: empty,
  },
  admin_permission_grant_revoked: {
    title: t('Admin permission grant revoked', 'Permiso de administrador revocado', 'Autorisation d’administrateur révoquée', 'Pèmisyon administratè revoke', 'تم إلغاء إذن مشرف'),
    body: empty,
  },
  business_invite_expired: {
    title: t('Invitation expired', 'Invitación vencida', 'Invitation expirée', 'Envitasyon an ekspire', 'انتهت صلاحية الدعوة'),
    body: empty,
  },
  credential_removed: {
    title: t('Credential Removed', 'Credencial eliminada', 'Identifiant supprimé', 'Idantifyan an retire', 'تمت إزالة بيانات الاعتماد'),
    body: empty,
  },
  planned_need_expired: {
    title: t("Preferred helper didn't respond", 'El ayudante preferido no respondió', 'L’aide préférée n’a pas répondu', 'Edè ou pi renmen an pa t reponn', 'لم يستجب المساعد المفضل'),
    body: empty,
  },
  planned_need_request: {
    title: t('A customer wants to hire you', 'Un cliente quiere contratarte', 'Un client veut vous engager', 'Yon kliyan vle anboche ou', 'عميل يريد توظيفك'),
    body: empty,
  },
  preferred_helper_accepted: {
    title: t('Your preferred helper confirmed availability', 'Tu ayudante preferido confirmó su disponibilidad', 'Votre prestataire préféré a confirmé sa disponibilité', 'Èd prefere ou konfime li disponib', 'أكد المساعد المفضل لديك توفره'),
    body: empty,
  },
  preferred_helper_declined: {
    title: t('Preferred helper declined', 'El ayudante preferido declinó', 'L’aide préférée a décliné', 'Edè ou pi renmen an refize', 'رفض المساعد المفضل'),
    body: empty,
  },
  waitlist_slot_available: {
    title: t('A slot opened up', 'Se liberó un lugar', 'Une place s’est libérée', 'Yon plas libere', 'أصبحت خانة متاحة'),
    body: empty,
  },
  content_warning: {
    title: t('Content warning issued', 'Advertencia de contenido emitida', 'Avertissement de contenu émis', 'Avètisman kontni emèt', 'تم إصدار تحذير محتوى'),
    body: empty,
  },
  watchlist_booking: {
    title: t('Watched user posted a job', 'Un usuario vigilado publicó un trabajo', 'Un utilisateur surveillé a publié une mission', 'Yon itilizatè yo siveye pibliye yon travay', 'نشر مستخدم تحت المراقبة مهمة'),
    body: empty,
  },
  watchlist_ticket: {
    title: t('Watched user opened a ticket', 'Un usuario vigilado abrió un ticket', 'Un utilisateur surveillé a ouvert un ticket', 'Yon itilizatè yo siveye louvri yon tikè', 'فتح مستخدم تحت المراقبة تذكرة'),
    body: empty,
  },
  watchlist_dispute: {
    title: t('Watched user in a new dispute', 'Usuario vigilado en una nueva disputa', 'Utilisateur surveillé dans un nouveau litige', 'Itilizatè yo siveye nan yon nouvo dispit', 'مستخدم تحت المراقبة في نزاع جديد'),
    body: empty,
  },
  consulting_referral_declined: {
    title: t('Consultant declined a referral', 'El consultor declinó una referencia', 'Le consultant a décliné une recommandation', 'Konsiltan an refize yon referans', 'رفض المستشار إحالة'),
    body: empty,
  },
  consulting_milestone_added: {
    title: t('A milestone was added to your engagement', 'Se añadió un hito a tu encargo', 'Une étape a été ajoutée à votre mission', 'Yo ajoute yon etap nan angajman ou a', 'تمت إضافة مرحلة إلى مهمتك'),
    body: empty,
  },
  consulting_practice_support_requested: {
    title: t('Consultant requested practice support', 'El consultor pidió apoyo de práctica', 'Le consultant a demandé un soutien de pratique', 'Konsiltan an mande sipò pratik', 'طلب المستشار دعم الممارسة'),
    body: empty,
  },
  driver_document_renewal: {
    title: t('Driver document expiring soon', 'Documento del conductor por vencer pronto', 'Document du chauffeur bientôt expiré', 'Dokiman chofè a ap ekspire byento', 'مستند السائق على وشك الانتهاء قريبًا'),
    body: empty,
  },
  delivery_offer_expired: {
    title: t('Delivery offer expired', 'Oferta de entrega vencida', 'Offre de livraison expirée', 'Òf livrezon an ekspire', 'انتهت صلاحية عرض التوصيل'),
    body: empty,
  },
  business_invoice_paid: {
    title: t('Invoice marked paid', 'Factura marcada como pagada', 'Facture marquée payée', 'Fakti a make kòm peye', 'تم وضع علامة مدفوع على الفاتورة'),
    body: empty,
  },
  food_order_ready: {
    title: t('Order ready for pickup', 'Pedido listo para recoger', 'Commande prête à retirer', 'Kòmand lan pare pou yo pran l', 'الطلب جاهز للاستلام'),
    body: empty,
  },
  appointment_created: {
    title: t('Appointment update', 'Actualización de cita', 'Mise à jour du rendez-vous', 'Mizajou randevou', 'تحديث الموعد'),
    body: empty,
  },
  appointment_in_progress: {
    title: t('Appointment update', 'Actualización de cita', 'Mise à jour du rendez-vous', 'Mizajou randevou', 'تحديث الموعد'),
    body: empty,
  },
  appointment_payment_recorded: {
    title: t('Appointment update', 'Actualización de cita', 'Mise à jour du rendez-vous', 'Mizajou randevou', 'تحديث الموعد'),
    body: empty,
  },
  appointment_pending: {
    title: t('Appointment update', 'Actualización de cita', 'Mise à jour du rendez-vous', 'Mizajou randevou', 'تحديث الموعد'),
    body: empty,
  },
  appointment_staff_reassigned: {
    title: t('Appointment update', 'Actualización de cita', 'Mise à jour du rendez-vous', 'Mizajou randevou', 'تحديث الموعد'),
    body: empty,
  },
  restaurant_erasure_completed: {
    title: t('Your data erasure is complete', 'Tu borrado de datos está completo', 'Votre effacement de données est terminé', 'Efase done ou a fini', 'اكتمل مسح بياناتك'),
    body: empty,
  },
  restaurant_erasure_decided: {
    title: t('Your data erasure request was decided', 'Se resolvió tu solicitud de borrado de datos', 'Votre demande d’effacement de données a été traitée', 'Yo trete demann efase done ou a', 'تم البت في طلب مسح بياناتك'),
    body: empty,
  },
  credit_cashout_failed: {
    title: t('Your cash-out failed', 'Tu retiro falló', 'Votre retrait a échoué', 'Retrè ou a echwe', 'فشل سحبك'),
    body: empty,
  },
  credit_cashout_paid: {
    title: t('Your cash-out was paid', 'Tu retiro fue pagado', 'Votre retrait a été payé', 'Retrè ou a peye', 'تم دفع سحبك'),
    body: empty,
  },
  support_follow_up_due: {
    title: t('Support follow-up due', 'Seguimiento de soporte pendiente', 'Suivi de support dû', 'Swivi sipò a dwe fèt', 'حان موعد متابعة الدعم'),
    body: empty,
  },
};

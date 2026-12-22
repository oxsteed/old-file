'use strict';

// G11 rental lifecycle notification templates (D-603 onwards). Titles and
// bodies resolve through tNotif, the same split-template pattern as
// disputeNotificationTemplates: a 0-hit grep on i18n.js alone does NOT
// prove a type is lost (S-E1 lesson). Every type registered here must
// also be registered in server/utils/notificationTypeCatalog.js, and
// every send goes through server/utils/toolRentalNotifications.js so the
// renter's notify_bookings toggle is honored.
const t = (en, es, fr, ht, ar) => ({ en, es, fr, ht, ar });

exports.toolRentalNotifications = {
  // G11-A1/A3 (D-603): the renter recorded payment proof; the owner must
  // confirm receipt before the booking leaves invoice_sent.
  tool_rental_payment_proof_submitted: {
    title: t('A renter recorded a rental payment', 'Un arrendatario registró un pago de alquiler', 'Un locataire a enregistré un paiement de location', 'Yon lokatè anrejistre yon peman lokasyon', 'سجّل مستأجر دفعة إيجار'),
    body: t('A renter recorded payment for a tool rental. Open the booking to check the reference and confirm receipt.', 'Un arrendatario registró el pago de un alquiler de herramientas. Abre la reserva para revisar la referencia y confirmar la recepción.', 'Un locataire a enregistré le paiement d’une location d’outil. Ouvrez la réservation pour vérifier la référence et confirmer la réception.', 'Yon lokatè anrejistre peman pou yon lokasyon zouti. Louvri rezervasyon an pou tcheke referans lan epi konfime resepsyon an.', 'سجّل مستأجر دفعة لإيجار أداة. افتح الحجز للتحقق من المرجع وتأكيد الاستلام.'),
  },
  // G11-A1/A3 (D-603): the owner confirmed receipt; the booking is paid.
  tool_rental_payment_confirmed: {
    title: t('Your rental payment was confirmed', 'Se confirmó el pago de tu alquiler', 'Le paiement de votre location a été confirmé', 'Peman lokasyon ou a konfime', 'تم تأكيد دفعة الإيجار الخاصة بك'),
    body: t('The tool owner confirmed receipt of your payment. The booking is confirmed and pickup can proceed.', 'El propietario confirmó la recepción de tu pago. La reserva está confirmada y puedes proceder con la recogida.', 'Le propriétaire a confirmé la réception de votre paiement. La réservation est confirmée et la récupération peut avoir lieu.', 'Pwopriyetè zouti a konfime li resevwa peman ou. Rezèvasyon an konfime epi ou ka kontinye ak ramase a.', 'أكّد مالك الأداة استلام دفعتك. تم تأكيد الحجز ويمكن المتابعة إلى الاستلام.'),
  },
  // G11-A5 (D-609): the owner approved the booking request.
  tool_rental_booking_approved: {
    title: t('Your rental request was approved', 'Se aprobó tu solicitud de alquiler', 'Votre demande de location a été approuvée', 'Demann lokasyon ou a apwouve', 'تمت الموافقة على طلب الإيجار الخاص بك'),
    body: t('The tool owner approved your rental request. You can now proceed to payment.', 'El propietario aprobó tu solicitud de alquiler. Ya puedes proceder con el pago.', 'Le propriétaire a approuvé votre demande de location. Vous pouvez maintenant procéder au paiement.', 'Pwopriyetè zouti a apwouve demann lokasyon ou. Ou ka kontinye ak peman an kounye a.', 'وافق مالك الأداة على طلب الإيجار الخاص بك. يمكنك الآن المتابعة إلى الدفع.'),
  },
  // G11-A5 (D-609): the owner declined the booking request.
  tool_rental_booking_declined: {
    title: t('Your rental request was declined', 'Se rechazó tu solicitud de alquiler', 'Votre demande de location a été refusée', 'Demann lokasyon ou a refize', 'تم رفض طلب الإيجار الخاص بك'),
    body: t('The tool owner declined your rental request. You can look for another tool.', 'El propietario rechazó tu solicitud de alquiler. Puedes buscar otra herramienta.', 'Le propriétaire a refusé votre demande de location. Vous pouvez chercher un autre outil.', 'Pwopriyetè zouti a refize demann lokasyon ou. Ou ka chèche yon lòt zouti.', 'رفض مالك الأداة طلب الإيجار الخاص بك. يمكنك البحث عن أداة أخرى.'),
  },
  // G11-A5 (D-609): the owner sent the invoice.
  tool_rental_invoice_sent: {
    title: t('Your rental invoice arrived', 'Llegó tu factura de alquiler', 'Votre facture de location est arrivée', 'Fakti lokasyon ou a rive', 'وصلت فاتورة الإيجار الخاصة بك'),
    body: t('The tool owner sent your rental invoice. Open the booking to review it and record your payment.', 'El propietario envió tu factura de alquiler. Abre la reserva para revisarla y registrar tu pago.', 'Le propriétaire a envoyé votre facture de location. Ouvrez la réservation pour la vérifier et enregistrer votre paiement.', 'Pwopriyetè zouti a voye fakti lokasyon ou. Louvri rezervasyon an pou revize li epi anrejistre peman ou.', 'أرسل مالك الأداة فاتورة الإيجار الخاصة بك. افتح الحجز لمراجعتها وتسجيل دفعتك.'),
  },
  // G11-A5 (D-609): the other party cancelled the booking.
  tool_rental_booking_cancelled: {
    title: t('A rental booking was cancelled', 'Se canceló una reserva de alquiler', 'Une réservation de location a été annulée', 'Yon rezervasyon lokasyon anile', 'تم إلغاء حجز إيجار'),
    body: t('The other party cancelled a rental booking. Open the booking to review it.', 'La otra parte canceló una reserva de alquiler. Abre la reserva para revisarla.', 'L’autre partie a annulé une réservation de location. Ouvrez la réservation pour la vérifier.', 'Lòt pati a anile yon rezervasyon lokasyon. Louvri rezervasyon an pou revize li.', 'ألغى الطرف الآخر حجز إيجار. افتح الحجز لمراجعته.'),
  },
  // G11R-A5: a pending request expired without owner approval.
  tool_rental_booking_expired: {
    title: t('A rental booking expired', 'Una solicitud de alquiler expiró', 'Une demande de location a expiré', 'Yon demann lokasyon ekspire', 'انتهت صلاحية طلب إيجار'),
    body: t('A rental booking expired because it was not completed in time. The dates are open again.', 'Una solicitud de alquiler pendiente expiró porque no se aprobó a tiempo. Las fechas están disponibles de nuevo.', 'Une demande de location en attente a expiré car elle n’a pas été approuvée à temps. Les dates sont à nouveau disponibles.', 'Yon demann lokasyon ki te annatant ekspire paske yo pa t apwouve l alè. Dat yo disponib ankò.', 'انتهت صلاحية طلب إيجار معلق لأنه لم تتم الموافقة عليه في الوقت المناسب. التواريخ متاحة من جديد.'),
  },
  // G11-B2 (D-609): the tool was marked returned.
  tool_rental_return_marked: {
    title: t('A rental tool was marked returned', 'Se marcó una herramienta de alquiler como devuelta', 'Un outil de location a été marqué comme rendu', 'Yo make yon zouti lokasyon kòm retounen', 'تم وضع علامة على أداة إيجار بأنها مُعادة'),
    body: t('The other party marked the tool as returned. Open the booking to review the return.', 'La otra parte marcó la herramienta como devuelta. Abre la reserva para revisar la devolución.', 'L’autre partie a marqué l’outil comme rendu. Ouvrez la réservation pour vérifier le retour.', 'Lòt pati a make zouti a kòm retounen. Louvri rezervasyon an pou revize retou a.', 'وضع الطرف الآخر علامة على الأداة بأنها مُعادة. افتح الحجز لمراجعة الإعادة.'),
  },
  // G11-B2 (D-609): a damage claim was filed on the booking.
  tool_rental_damage_claim_filed: {
    title: t('A damage claim was filed on your rental', 'Se presentó una reclamación por daños en tu alquiler', 'Une réclamation pour dommages a été déposée sur votre location', 'Yo depoze yon reklamasyon domaj sou lokasyon ou', 'تم تقديم مطالبة أضرار على إيجارك'),
    body: t('The other party filed a damage claim on a booking. Open the booking to review it.', 'La otra parte presentó una reclamación por daños en una reserva. Abre la reserva para revisarla.', 'L’autre partie a déposé une réclamation pour dommages sur une réservation. Ouvrez la réservation pour la vérifier.', 'Lòt pati a depoze yon reklamasyon domaj sou yon rezervasyon. Louvri rezervasyon an pou revize li.', 'قدّم الطرف الآخر مطالبة أضرار على حجز. افتح الحجز لمراجعتها.'),
  },
  // G11-B2 (D-609): the claim was resolved by the other party.
  tool_rental_damage_claim_resolved: {
    title: t('Your damage claim was resolved', 'Se resolvió tu reclamación por daños', 'Votre réclamation pour dommages a été résolue', 'Reklamasyon domaj ou a rezoud', 'تمت تسوية مطالبة الأضرار الخاصة بك'),
    body: t('The other party resolved your damage claim. Open the booking to review the resolution.', 'La otra parte resolvió tu reclamación por daños. Abre la reserva para revisar la resolución.', 'L’autre partie a résolu votre réclamation pour dommages. Ouvrez la réservation pour vérifier la résolution.', 'Lòt pati a rezoud reklamasyon domaj ou. Louvri rezervasyon an pou revize rezolisyon an.', 'سوّى الطرف الآخر مطالبة الأضرار الخاصة بك. افتح الحجز لمراجعة التسوية.'),
  },
  // G11-B2 (D-609): the filer acknowledged the claim resolution.
  tool_rental_damage_claim_acknowledged: {
    title: t('A damage claim resolution was acknowledged', 'Se reconoció la resolución de una reclamación por daños', 'La résolution d’une réclamation pour dommages a été reconnue', 'Yo rekonèt rezolisyon yon reklamasyon domaj', 'تم الإقرار بتسوية مطالبة أضرار'),
    body: t('The filer acknowledged the damage claim resolution. Open the booking to review it.', 'El reclamante reconoció la resolución de la reclamación por daños. Abre la reserva para revisarla.', 'Le déposant a reconnu la résolution de la réclamation pour dommages. Ouvrez la réservation pour la vérifier.', 'Moun ki te depoze reklamasyon an rekonèt rezolisyon reklamasyon domaj la. Louvri rezervasyon an pou revize li.', 'أقرّ مقدّم المطالبة بتسوية مطالبة الأضرار. افتح الحجز لمراجعتها.'),
  },
  // G11-B2 (D-609): a message was posted on an escalation thread.
  // Sent by the disputes controller's own sender (safety thread, same
  // as the Wave 3 open/resolved notices), not the bookings toggle.
  tool_rental_escalation_replied: {
    title: t('New message on your rental escalation', 'Nuevo mensaje en tu escalación de alquiler', 'Nouveau message sur votre escalade de location', 'Nouvo mesaj sou eskalasyon lokasyon ou', 'رسالة جديدة على تصعيد الإيجار الخاص بك'),
    body: t('Someone posted a new message on a rental escalation. Open the booking to read it.', 'Alguien publicó un nuevo mensaje en una escalación de alquiler. Abre la reserva para leerlo.', 'Quelqu’un a publié un nouveau message sur une escalade de location. Ouvrez la réservation pour le lire.', 'Yon moun poste yon nouvo mesaj sou yon eskalasyon lokasyon. Louvri rezervasyon an pou li li.', 'نشر شخص ما رسالة جديدة على تصعيد إيجار. افتح الحجز لقراءتها.'),
  },
  // G11-B2 (D-609): the renter proposed a new return date.
  tool_rental_reschedule_proposed: {
    title: t('A new return date was proposed', 'Se propuso una nueva fecha de devolución', 'Une nouvelle date de retour a été proposée', 'Yo pwopoze yon nouvo dat retou', 'تم اقتراح موعد إعادة جديد'),
    body: t('The renter proposed a new return date for a rental. Open the booking to decide.', 'El arrendatario propuso una nueva fecha de devolución para un alquiler. Abre la reserva para decidir.', 'Le locataire a proposé une nouvelle date de retour pour une location. Ouvrez la réservation pour décider.', 'Lokatè a pwopoze yon nouvo dat retou pou yon lokasyon. Louvri rezervasyon an pou deside.', 'اقترح المستأجر موعد إعادة جديدًا لإيجار. افتح الحجز لاتخاذ القرار.'),
  },
  // G11-B2 (D-609): the owner approved the proposed return date.
  tool_rental_reschedule_approved: {
    title: t('Your new return date was approved', 'Se aprobó tu nueva fecha de devolución', 'Votre nouvelle date de retour a été approuvée', 'Nouvo dat retou ou a apwouve', 'تمت الموافقة على موعد الإعادة الجديد الخاص بك'),
    body: t('The tool owner approved your proposed return date. Open the booking to review it.', 'El propietario aprobó tu fecha de devolución propuesta. Abre la reserva para revisarla.', 'Le propriétaire a approuvé votre date de retour proposée. Ouvrez la réservation pour la vérifier.', 'Pwopriyetè zouti a apwouve nouvo dat retou ou te pwopoze a. Louvri rezervasyon an pou revize li.', 'وافق مالك الأداة على موعد الإعادة المقترح. افتح الحجز لمراجعته.'),
  },
  // G11-B2 (D-609): the owner declined the proposed return date.
  tool_rental_reschedule_declined: {
    title: t('Your new return date was declined', 'Se rechazó tu nueva fecha de devolución', 'Votre nouvelle date de retour a été refusée', 'Nouvo dat retou ou a refize', 'تم رفض موعد الإعادة الجديد الخاص بك'),
    body: t('The tool owner declined your proposed return date. Open the booking to review the reason.', 'El propietario rechazó tu fecha de devolución propuesta. Abre la reserva para revisar el motivo.', 'Le propriétaire a refusé votre date de retour proposée. Ouvrez la réservation pour vérifier le motif.', 'Pwopriyetè zouti a refize nouvo dat retou ou te pwopoze a. Louvri rezervasyon an pou revize rezon an.', 'رفض مالك الأداة موعد الإعادة المقترح. افتح الحجز لمراجعة السبب.'),
  },
  // G11-B2 (D-609): a refund settlement was proposed.
  tool_rental_refund_proposed: {
    title: t('A refund settlement was proposed', 'Se propuso un acuerdo de reembolso', 'Un règlement de remboursement a été proposé', 'Yo pwopoze yon akò ranbousman', 'تم اقتراح تسوية استرداد'),
    body: t('The other party proposed a refund settlement for a cancelled booking. Open the booking to review it.', 'La otra parte propuso un acuerdo de reembolso para una reserva cancelada. Abre la reserva para revisarlo.', 'L’autre partie a proposé un règlement de remboursement pour une réservation annulée. Ouvrez la réservation pour le vérifier.', 'Lòt pati a pwopoze yon akò ranbousman pou yon rezervasyon anile. Louvri rezervasyon an pou revize li.', 'اقترح الطرف الآخر تسوية استرداد لحجز ملغى. افتح الحجز لمراجعتها.'),
  },
  // G11-B2 (D-609): the other party agreed to the refund settlement.
  tool_rental_refund_confirmed: {
    title: t('Your refund settlement was agreed', 'Se acordó tu acuerdo de reembolso', 'Votre règlement de remboursement a été accepté', 'Akò ranbousman ou a dakò', 'تمت الموافقة على تسوية الاسترداد الخاصة بك'),
    body: t('The other party agreed to your proposed refund settlement. Open the booking to review it.', 'La otra parte aceptó tu acuerdo de reembolso propuesto. Abre la reserva para revisarlo.', 'L’autre partie a accepté votre règlement de remboursement proposé. Ouvrez la réservation pour le vérifier.', 'Lòt pati a dakò ak akò ranbousman ou te pwopoze a. Louvri rezervasyon an pou revize li.', 'وافق الطرف الآخر على تسوية الاسترداد التي اقترحتها. افتح الحجز لمراجعتها.'),
  },
  // G11-B2 (D-609): the agreed refund was marked settled.
  tool_rental_refund_settled: {
    title: t('A refund settlement was marked settled', 'Se marcó un acuerdo de reembolso como liquidado', 'Un règlement de remboursement a été marqué comme réglé', 'Yo make yon akò ranbousman kòm regle', 'تم وضع علامة على تسوية استرداد كمسددة'),
    body: t('The other party marked the agreed refund settlement as settled. Open the booking to review it.', 'La otra parte marcó el acuerdo de reembolso acordado como liquidado. Abre la reserva para revisarlo.', 'L’autre partie a marqué le règlement de remboursement convenu comme réglé. Ouvrez la réservation pour le vérifier.', 'Lòt pati a make akò ranbousman yo te dakò sou li a kòm regle. Louvri rezervasyon an pou revize li.', 'وضع الطرف الآخر علامة على تسوية الاسترداد المتفق عليها كمسددة. افتح الحجز لمراجعتها.'),
  },
  // G11-B2 (D-609): the owner resolved the deposit.
  tool_rental_deposit_resolved: {
    title: t('Your rental deposit was resolved', 'Se resolvió el depósito de tu alquiler', 'Votre dépôt de location a été résolu', 'Depo lokasyon ou a rezoud', 'تمت تسوية وديعة الإيجار الخاصة بك'),
    body: t('The tool owner resolved your deposit. Open the booking to review the resolution.', 'El propietario resolvió el depósito de tu alquiler. Abre la reserva para revisar la resolución.', 'Le propriétaire a résolu votre dépôt de location. Ouvrez la réservation pour vérifier la résolution.', 'Pwopriyetè zouti a rezoud depo lokasyon ou. Louvri rezervasyon an pou revize rezolisyon an.', 'سوّى مالك الأداة وديعة الإيجار الخاصة بك. افتح الحجز لمراجعة التسوية.'),
  },
  // G11-B2 (D-609): the renter acknowledged the deposit resolution.
  tool_rental_deposit_acknowledged: {
    title: t('A deposit resolution was acknowledged', 'Se reconoció la resolución de un depósito', 'La résolution d’un dépôt a été reconnue', 'Yo rekonèt rezolisyon yon depo', 'تم الإقرار بتسوية وديعة'),
    body: t('The renter acknowledged the deposit resolution. Open the booking to review it.', 'El arrendatario reconoció la resolución del depósito. Abre la reserva para revisarla.', 'Le locataire a reconnu la résolution du dépôt. Ouvrez la réservation pour la vérifier.', 'Lokatè a rekonèt rezolisyon depo a. Louvri rezervasyon an pou revize li.', 'أقرّ المستأجر بتسوية الوديعة. افتح الحجز لمراجعتها.'),
  },
  // G11R-B2: the renter asked to extend the rental; the owner decides.
  tool_rental_extension_requested: {
    title: t('A rental extension was requested', 'Se solicitó una extensión de alquiler', 'Une prolongation de location a été demandée', 'Yo mande yon ekstansyon lokasyon', 'تم طلب تمديد إيجار'),
    body: t('The renter requested a later return date for a rental. Open the booking to decide.', 'El arrendatario solicitó una fecha de devolución posterior para un alquiler. Abre la reserva para decidir.', 'Le locataire a demandé une date de retour plus tardive pour une location. Ouvrez la réservation pour décider.', 'Lokatè a mande yon dat retou pi ta pou yon lokasyon. Louvri rezervasyon an pou deside.', 'طلب المستأجر موعد إعادة لاحقًا لإيجار. افتح الحجز لاتخاذ القرار.'),
  },
  // G11R-B2: the owner approved the extension.
  tool_rental_extension_approved: {
    title: t('Your rental extension was approved', 'Se aprobó la extensión de tu alquiler', 'Votre prolongation de location a été approuvée', 'Ekstansyon lokasyon ou a apwouve', 'تمت الموافقة على تمديد الإيجار الخاص بك'),
    body: t('The tool owner approved your extension request. Open the booking to review the new return date.', 'El propietario aprobó tu solicitud de extensión. Abre la reserva para revisar la nueva fecha de devolución.', 'Le propriétaire a approuvé votre demande de prolongation. Ouvrez la réservation pour vérifier la nouvelle date de retour.', 'Pwopriyetè zouti a apwouve demann ekstansyon ou. Louvri rezervasyon an pou revize nouvo dat retou a.', 'وافق مالك الأداة على طلب التمديد الخاص بك. افتح الحجز لمراجعة موعد الإعادة الجديد.'),
  },
  // G11R-B2: the owner declined the extension.
  tool_rental_extension_declined: {
    title: t('Your rental extension was declined', 'Se rechazó la extensión de tu alquiler', 'Votre prolongation de location a été refusée', 'Ekstansyon lokasyon ou a refize', 'تم رفض تمديد الإيجار الخاص بك'),
    body: t('The tool owner declined your extension request. Open the booking to review the return date.', 'El propietario rechazó tu solicitud de extensión. Abre la reserva para revisar la fecha de devolución.', 'Le propriétaire a refusé votre demande de prolongation. Ouvrez la réservation pour vérifier la date de retour.', 'Pwopriyetè zouti a refize demann ekstansyon ou. Louvri rezervasyon an pou revize dat retou a.', 'رفض مالك الأداة طلب التمديد الخاص بك. افتح الحجز لمراجعة موعد الإعادة.'),
  },
  // G11R-B2: a return condition report was filed.
  tool_rental_return_report_filed: {
    title: t('A return condition report was filed', 'Se presentó un informe de condición de devolución', 'Un rapport d’état de retour a été déposé', 'Yo depoze yon rapò kondisyon retou', 'تم تقديم تقرير حالة الإعادة'),
    body: t('The other party filed a return condition report on a booking. Open the booking to review it.', 'La otra parte presentó un informe de condición de devolución en una reserva. Abre la reserva para revisarlo.', 'L’autre partie a déposé un rapport d’état de retour sur une réservation. Ouvrez la réservation pour le vérifier.', 'Lòt pati a depoze yon rapò kondisyon retou sou yon rezervasyon. Louvri rezervasyon an pou revize li.', 'قدّم الطرف الآخر تقرير حالة إعادة على حجز. افتح الحجز لمراجعته.'),
  },
  // G11S-B4: a pickup condition report was filed.
  tool_rental_pickup_report_filed: {
    title: t('A pickup condition report was filed', 'Se presentó un informe de condición de recogida', 'Un rapport d’état de récupération a été déposé', 'Yo depoze yon rapò kondisyon ramase', 'تم تقديم تقرير حالة الاستلام'),
    body: t('The other party filed a pickup condition report on a booking. Open the booking to review it before pickup is confirmed.', 'La otra parte presentó un informe de condición de recogida en una reserva. Abre la reserva para revisarlo antes de confirmar la recogida.', 'L’autre partie a déposé un rapport d’état de récupération sur une réservation. Ouvrez la réservation pour le vérifier avant la confirmation de la récupération.', 'Lòt pati a depoze yon rapò kondisyon ramase sou yon rezervasyon. Louvri rezervasyon an pou revize l anvan yo konfime ramase a.', 'قدّم الطرف الآخر تقرير حالة استلام على حجز. افتح الحجز لمراجعته قبل تأكيد الاستلام.'),
  },
  // G11S-B4: the renter cancelled their extension request.
  tool_rental_extension_cancelled: {
    title: t('A rental extension request was cancelled', 'Se canceló una solicitud de extensión de alquiler', 'Une demande de prolongation de location a été annulée', 'Yo anile yon demann ekstansyon lokasyon', 'تم إلغاء طلب تمديد إيجار'),
    body: t('The renter cancelled their extension request. The original return date stands. Open the booking to review it.', 'El arrendatario canceló su solicitud de extensión. La fecha de devolución original se mantiene. Abre la reserva para revisarla.', 'Le locataire a annulé sa demande de prolongation. La date de retour d’origine reste valable. Ouvrez la réservation pour la vérifier.', 'Lokatè a anile demann ekstansyon li. Dat retou orijinal la rete. Louvri rezervasyon an pou revize l.', 'ألغى المستأجر طلب التمديد الخاص به. يبقى موعد الإعادة الأصلي قائمًا. افتح الحجز لمراجعته.'),
  },
  // G11R-B2: missing accessories were recorded on the return report.
  tool_rental_missing_accessory_recorded: {
    title: t('Missing accessories were recorded on your rental', 'Se registraron accesorios faltantes en tu alquiler', 'Des accessoires manquants ont été enregistrés sur votre location', 'Yo anrejistre akseswa ki manke sou lokasyon ou', 'تم تسجيل ملحقات مفقودة على إيجارك'),
    body: t('A return report recorded missing accessories on a booking. Open the booking to review them.', 'Un informe de devolución registró accesorios faltantes en una reserva. Abre la reserva para revisarlos.', 'Un rapport de retour a enregistré des accessoires manquants sur une réservation. Ouvrez la réservation pour les vérifier.', 'Yon rapò retou anrejistre akseswa ki manke sou yon rezervasyon. Louvri rezervasyon an pou revize yo.', 'سجّل تقرير إعادة ملحقات مفقودة على حجز. افتح الحجز لمراجعتها.'),
  },
  // G11R-B2: the owner resolved the missing accessories.
  tool_rental_missing_accessory_resolved: {
    title: t('Missing accessories were resolved', 'Se resolvieron los accesorios faltantes', 'Les accessoires manquants ont été résolus', 'Akseswa ki manke yo rezoud', 'تمت تسوية الملحقات المفقودة'),
    body: t('The tool owner resolved the missing accessories on a booking. Open the booking to review and acknowledge.', 'El propietario resolvió los accesorios faltantes en una reserva. Abre la reserva para revisarlo y reconocerlo.', 'Le propriétaire a résolu les accessoires manquants sur une réservation. Ouvrez la réservation pour vérifier et reconnaître.', 'Pwopriyetè zouti a rezoud akseswa ki manke yo sou yon rezervasyon. Louvri rezervasyon an pou revize epi rekonèt.', 'سوّى مالك الأداة الملحقات المفقودة على حجز. افتح الحجز للمراجعة والإقرار.'),
  },
  // G11R-B2: the renter acknowledged the missing-accessory resolution.
  tool_rental_missing_accessory_acknowledged: {
    title: t('A missing-accessory resolution was acknowledged', 'Se reconoció la resolución de accesorios faltantes', 'La résolution des accessoires manquants a été reconnue', 'Yo rekonèt rezolisyon akseswa ki manke yo', 'تم الإقرار بتسوية الملحقات المفقودة'),
    body: t('The renter acknowledged the missing-accessory resolution. Open the booking to review it.', 'El arrendatario reconoció la resolución de accesorios faltantes. Abre la reserva para revisarla.', 'Le locataire a reconnu la résolution des accessoires manquants. Ouvrez la réservation pour la vérifier.', 'Lokatè a rekonèt rezolisyon akseswa ki manke yo. Louvri rezervasyon an pou revize li.', 'أقرّ المستأجر بتسوية الملحقات المفقودة. افتح الحجز لمراجعتها.'),
  },
  // G11R-B2: the renter disputed the missing-accessory resolution.
  tool_rental_missing_accessory_disputed: {
    title: t('A missing-accessory resolution was disputed', 'Se disputó la resolución de accesorios faltantes', 'La résolution des accessoires manquants a été contestée', 'Yo konteste rezolisyon akseswa ki manke yo', 'تم الاعتراض على تسوية الملحقات المفقودة'),
    body: t('The renter disputed the missing-accessory resolution. Open the booking to review it.', 'El arrendatario disputó la resolución de accesorios faltantes. Abre la reserva para revisarla.', 'Le locataire a contesté la résolution des accessoires manquants. Ouvrez la réservation pour la vérifier.', 'Lokatè a konteste rezolisyon akseswa ki manke yo. Louvri rezervasyon an pou revize li.', 'اعترض المستأجر على تسوية الملحقات المفقودة. افتح الحجز لمراجعتها.'),
  },
  // G11R-B2: the owner completed the booking after return.
  tool_rental_booking_completed: {
    title: t('Your rental booking was completed', 'Se completó tu reserva de alquiler', 'Votre réservation de location a été terminée', 'Rezèvasyon lokasyon ou a fini', 'اكتمل حجز الإيجار الخاص بك'),
    body: t('The tool owner marked the rental booking completed. Open the booking to review it.', 'El propietario marcó la reserva de alquiler como completada. Abre la reserva para revisarla.', 'Le propriétaire a marqué la réservation de location comme terminée. Ouvrez la réservation pour la vérifier.', 'Pwopriyetè zouti a make rezèvasyon lokasyon an kòm fini. Louvri rezervasyon an pou revize li.', 'وضع مالك الأداة علامة على حجز الإيجار كاكتمل. افتح الحجز لمراجعته.'),
  },
  // G11R-A9: a renter requested a booking; the owner decides and sees
  // the pickup appointment choice on the booking.
  tool_rental_booking_requested: {
    title: t('A renter requested your tool', 'Un arrendatario solicitó tu herramienta', 'Un locataire a demandé votre outil', 'Yon lokatè mande zouti ou', 'طلب مستأجر أداتك'),
    body: t('A renter requested a booking for your tool, including a pickup time or a note to arrange it in chat. Open the booking to approve or decline.', 'Un arrendatario solicitó una reserva para tu herramienta, con una hora de recogida o una nota para acordarla en el chat. Abre la reserva para aprobar o rechazar.', 'Un locataire a demandé une réservation pour votre outil, avec une heure de récupération ou une note pour l’organiser dans le chat. Ouvrez la réservation pour approuver ou refuser.', 'Yon lokatè mande yon rezervasyon pou zouti ou, ak yon lè ramase oswa yon nòt pou aranje l nan chat la. Louvri rezervasyon an pou apwouve oswa refize.', 'طلب مستأجر حجز أداتك، مع موعد استلام أو ملاحظة للترتيب في المحادثة. افتح الحجز للموافقة أو الرفض.'),
  },
  // G11-A5 (D-609): owner-facing copy for the payment-confirmation
  // email (sendPaymentConfirmedToOwner). Email-only: never sent
  // in-app, so it has no notifyRental call site; the renter-facing
  // tool_rental_payment_confirmed entry above is the in-app one.
  tool_rental_payment_confirmed_owner: {
    title: t('You confirmed a rental payment', 'Confirmaste un pago de alquiler', 'Vous avez confirmé un paiement de location', 'Ou konfime yon peman lokasyon', 'أكّدت دفعة إيجار'),
    body: t('You confirmed receipt of the renter’s payment. The booking is confirmed, the deposit is now held, and pickup can proceed.', 'Confirmaste la recepción del pago del arrendatario. La reserva está confirmada, el depósito ahora está retenido y puedes proceder con la entrega.', 'Vous avez confirmé la réception du paiement du locataire. La réservation est confirmée, le dépôt est désormais retenu et la remise peut avoir lieu.', 'Ou konfime ou resevwa peman lokatè a. Rezèvasyon an konfime, depo a kenbe kounye a, epi ramase a ka kontinye.', 'أكّدت استلام دفعة المستأجر. تم تأكيد الحجز، والوديعة محتجزة الآن، ويمكن المتابعة إلى التسليم.'),
  },
};

'use strict';
// Groups 5-6 (items 201-300): business owner and team member notification
// copy in the five supported languages. Spread into utils/i18n.js.
const t = (en, es, fr, ht, ar) => ({ en, es, fr, ht, ar });

const businessTeamNotifications = {
  // BO-A6: admin-facing notice when a listing claim enters the queue.
  business_listing_claim_submitted: {
    title: t('A listing claim needs review', 'Un reclamo de perfil necesita revisión', 'Une revendication de fiche attend une révision', 'Yon demann fich bezwen revizyon', 'مطالبة بقائمة تحتاج إلى مراجعة'),
    body: t('{businessName} claimed the directory listing {listingName}. Review it in Business reviews.', '{businessName} reclamó el perfil del directorio {listingName}. Revísalo en Revisiones de negocios.', '{businessName} a revendiqué la fiche {listingName}. Examinez-la dans Révisions d’entreprise.', '{businessName} mande fich anyè {listingName}. Revize l nan Revizyon biznis.', 'طالب {businessName} بقائمة الدليل {listingName}. راجعها في مراجعات الأنشطة التجارية.'),
  },
  business_listing_claim_approved: {
    title: t('Your listing claim was approved', 'Tu reclamo del perfil fue aprobado', 'Votre revendication de fiche a été approuvée', 'Demann fich ou a apwouve', 'تمت الموافقة على مطالبتك بالقائمة'),
    body: t('The directory listing is now linked to your business.', 'El perfil del directorio ya está vinculado a tu negocio.', 'La fiche de l’annuaire est maintenant liée à votre entreprise.', 'Fich anyè a konekte ak biznis ou kounye a.', 'أصبحت قائمة الدليل مرتبطة بنشاطك التجاري الآن.'),
  },
  business_listing_claim_rejected: {
    title: t('Your listing claim was not approved', 'Tu reclamo del perfil no fue aprobado', 'Votre revendication de fiche n’a pas été approuvée', 'Demann fich ou a pa apwouve', 'لم تتم الموافقة على مطالبتك بالقائمة'),
    body: t('Open your business to see the reason and next steps.', 'Abre tu negocio para ver el motivo y los próximos pasos.', 'Ouvrez votre entreprise pour voir le motif et la suite.', 'Louvri biznis ou pou wè rezon an ak pwochen etap yo.', 'افتح نشاطك التجاري لمعرفة السبب والخطوات التالية.'),
  },
  business_service_issue_reported: {
    title: t('A customer reported a service issue', 'Un cliente reportó un problema con el servicio', 'Un client a signalé un problème de service', 'Yon kliyan siyale yon pwoblèm sèvis', 'أبلغ عميل عن مشكلة في الخدمة'),
    body: t('Review it in the owner console.', 'Revísalo en la consola del dueño.', 'Examinez-le dans la console du propriétaire.', 'Revize l nan konsòl pwopriyetè a.', 'راجعها في لوحة المالك.'),
  },
  business_service_issue_resolved: {
    title: t('Your service issue was reviewed', 'Tu problema con el servicio fue revisado', 'Votre problème de service a été examiné', 'Yo revize pwoblèm sèvis ou a', 'تمت مراجعة مشكلة الخدمة الخاصة بك'),
    body: t('Open My bookings to see the business’s response.', 'Abre Mis reservas para ver la respuesta del negocio.', 'Ouvrez Mes réservations pour voir la réponse de l’entreprise.', 'Louvri Rezèvasyon mwen pou wè repons biznis la.', 'افتح حجوزاتي لرؤية رد النشاط التجاري.'),
  },
  business_ownership_transfer_requested: {
    title: t('You were asked to take over a business', 'Te pidieron hacerte cargo de un negocio', 'On vous propose de reprendre une entreprise', 'Yo mande w pran responsablite yon biznis', 'طُلب منك تولي ملكية نشاط تجاري'),
    body: t('Review the ownership transfer in the owner console. It expires in 7 days.', 'Revisa la transferencia de propiedad en la consola del dueño. Vence en 7 días.', 'Examinez le transfert de propriété dans la console du propriétaire. Il expire dans 7 jours.', 'Revize transfè pwopriyete a nan konsòl pwopriyetè a. Li ekspire nan 7 jou.', 'راجع نقل الملكية في لوحة المالك. تنتهي صلاحيته خلال 7 أيام.'),
  },
  business_ownership_transfer_completed: {
    title: t('Business ownership changed', 'Cambió la propiedad del negocio', 'La propriété de l’entreprise a changé', 'Pwopriyete biznis la chanje', 'تغيرت ملكية النشاط التجاري'),
    body: t('The ownership transfer is complete. The previous owner is now a manager.', 'La transferencia de propiedad se completó. El dueño anterior ahora es gerente.', 'Le transfert de propriété est terminé. L’ancien propriétaire est désormais responsable.', 'Transfè pwopriyete a fini. Ansyen pwopriyetè a se yon manadjè kounye a.', 'اكتمل نقل الملكية. أصبح المالك السابق مديرًا الآن.'),
  },
  business_ownership_transfer_declined: {
    title: t('The ownership transfer did not go ahead', 'La transferencia de propiedad no se realizó', 'Le transfert de propriété n’a pas eu lieu', 'Transfè pwopriyete a pa fèt', 'لم يتم نقل الملكية'),
    body: t('Open the owner console for details.', 'Abre la consola del dueño para ver los detalles.', 'Ouvrez la console du propriétaire pour en savoir plus.', 'Louvri konsòl pwopriyetè a pou detay yo.', 'افتح لوحة المالك لمعرفة التفاصيل.'),
  },
  business_deputy_designated: {
    title: t('You are the owner’s deputy', 'Eres el suplente del dueño', 'Vous êtes l’adjoint du propriétaire', 'Ou se depite pwopriyetè a', 'أنت نائب المالك'),
    body: t('You can manage day-to-day operations until the end date the owner set.', 'Puedes gestionar las operaciones diarias hasta la fecha que fijó el dueño.', 'Vous pouvez gérer les opérations courantes jusqu’à la date fixée par le propriétaire.', 'Ou ka jere operasyon chak jou jiska dat pwopriyetè a fikse a.', 'يمكنك إدارة العمليات اليومية حتى تاريخ الانتهاء الذي حدده المالك.'),
  },
  business_work_transferred: {
    title: t('Work was moved to you', 'Se te asignó trabajo', 'Du travail vous a été confié', 'Yo transfere travay ba ou', 'نُقل إليك عمل'),
    body: t('{count} open items are now yours. Check My work.', 'Ahora tienes {count} pendientes. Revisa Mi trabajo.', '{count} éléments ouverts vous sont désormais attribués. Consultez Mon travail.', '{count} travay ouvè se pou ou kounye a. Gade Travay mwen.', 'أصبح لديك {count} من العناصر المفتوحة. راجع عملي.'),
  },
  business_appointment_reassigned: {
    title: t('The person for your visit changed', 'Cambió la persona de tu visita', 'La personne pour votre visite a changé', 'Moun pou vizit ou a chanje', 'تغيّر الشخص المسؤول عن زيارتك'),
    body: t('Your visit time has not changed. Open My bookings to see who is coming.', 'La hora de tu visita no cambió. Abre Mis reservas para ver quién viene.', 'L’heure de votre visite n’a pas changé. Ouvrez Mes réservations pour voir qui vient.', 'Lè vizit ou a pa chanje. Louvri Rezèvasyon mwen pou wè ki moun k ap vini.', 'لم يتغيّر موعد زيارتك. افتح حجوزاتي لمعرفة من سيأتي.'),
  },
  business_permission_requested: {
    title: t('A team member asked for access', 'Un miembro del equipo pidió acceso', 'Un membre de l’équipe demande un accès', 'Yon manm ekip mande aksè', 'طلب عضو في الفريق صلاحية وصول'),
    body: t('Review the request in the owner console.', 'Revisa la solicitud en la consola del dueño.', 'Examinez la demande dans la console du propriétaire.', 'Revize demann lan nan konsòl pwopriyetè a.', 'راجع الطلب في لوحة المالك.'),
  },
  business_permission_decided: {
    title: t('Your access request was answered', 'Respondieron tu solicitud de acceso', 'Votre demande d’accès a reçu une réponse', 'Yo reponn demann aksè ou', 'تم الرد على طلب الوصول الخاص بك'),
    body: t('Open My work to see the decision.', 'Abre Mi trabajo para ver la decisión.', 'Ouvrez Mon travail pour voir la décision.', 'Louvri Travay mwen pou wè desizyon an.', 'افتح عملي لرؤية القرار.'),
  },
  business_work_released: {
    title: t('A visit needs a new assignee', 'Una visita necesita otra persona asignada', 'Une visite doit être réattribuée', 'Yon vizit bezwen yon lòt moun', 'زيارة تحتاج إلى شخص آخر'),
    body: t('A team member released a visit. Assign it in the owner console.', 'Un miembro del equipo liberó una visita. Asígnala en la consola del dueño.', 'Un membre de l’équipe a libéré une visite. Attribuez-la dans la console du propriétaire.', 'Yon manm ekip lage yon vizit. Asiyen l nan konsòl pwopriyetè a.', 'أعاد أحد أعضاء الفريق زيارة. عيّنها من لوحة المالك.'),
  },
  business_dispatch_declined: {
    title: t('An assignment was declined', 'Rechazaron una asignación', 'Une affectation a été refusée', 'Yo refize yon asiyasyon', 'تم رفض تكليف'),
    body: t('The visit is unassigned again. Pick someone in the owner console.', 'La visita quedó sin asignar. Elige a alguien en la consola del dueño.', 'La visite n’est plus attribuée. Choisissez quelqu’un dans la console du propriétaire.', 'Vizit la san moun ankò. Chwazi yon moun nan konsòl pwopriyetè a.', 'أصبحت الزيارة دون تعيين. اختر شخصًا من لوحة المالك.'),
  },
  business_work_exception_raised: {
    title: t('A team member needs help', 'Un miembro del equipo necesita ayuda', 'Un membre de l’équipe a besoin d’aide', 'Yon manm ekip bezwen èd', 'عضو في الفريق يحتاج إلى مساعدة'),
    body: t('An issue was raised on a job. Review it in the owner console.', 'Se reportó un problema en un trabajo. Revísalo en la consola del dueño.', 'Un problème a été signalé sur une intervention. Examinez-le dans la console du propriétaire.', 'Yo siyale yon pwoblèm sou yon travay. Revize l nan konsòl pwopriyetè a.', 'تم الإبلاغ عن مشكلة في عمل. راجعها في لوحة المالك.'),
  },
  business_work_exception_updated: {
    title: t('Your issue was updated', 'Tu reporte fue actualizado', 'Votre signalement a été mis à jour', 'Yo mete siyalman ou ajou', 'تم تحديث بلاغك'),
    body: t('Open My work to see the status.', 'Abre Mi trabajo para ver el estado.', 'Ouvrez Mon travail pour voir le statut.', 'Louvri Travay mwen pou wè estati a.', 'افتح عملي لرؤية الحالة.'),
  },
  job_exception_raised: {
    title: t('A problem was reported on your job', 'Se reportó un problema en tu trabajo', 'Un problème a été signalé sur votre intervention', 'Yo siyale yon pwoblèm sou travay ou', 'تم الإبلاغ عن مشكلة في عملك'),
    body: t('Open the job to review it.', 'Abre el trabajo para revisarlo.', 'Ouvrez l’intervention pour l’examiner.', 'Louvri travay la pou revize l.', 'افتح العمل لمراجعته.'),
  },
  job_exception_updated: {
    title: t('Your job report was updated', 'Tu reporte del trabajo fue actualizado', 'Votre signalement a été mis à jour', 'Yo mete rapò travay ou ajou', 'تم تحديث بلاغ العمل الخاص بك'),
    body: t('Open the job to see the status.', 'Abre el trabajo para ver el estado.', 'Ouvrez l’intervention pour voir le statut.', 'Louvri travay la pou wè estati a.', 'افتح العمل لرؤية الحالة.'),
  },
  business_crew_allocated: {
    title: t('You were added to a job crew', 'Te agregaron al equipo de un trabajo', 'Vous avez été ajouté à l’équipe d’une intervention', 'Yo ajoute w nan ekip yon travay', 'تمت إضافتك إلى فريق عمل'),
    body: t('Confirm whether you can attend in My work.', 'Confirma en Mi trabajo si puedes asistir.', 'Confirmez votre présence dans Mon travail.', 'Konfime nan Travay mwen si ou ka vini.', 'أكّد في عملي ما إذا كان بإمكانك الحضور.'),
  },
  business_crew_declined: {
    title: t('A crew member can’t make it', 'Un miembro del equipo no puede asistir', 'Un membre de l’équipe ne peut pas venir', 'Yon manm ekip pa ka vini', 'أحد أعضاء الفريق لا يستطيع الحضور'),
    body: t('Check the job’s crew in My work.', 'Revisa el equipo del trabajo en Mi trabajo.', 'Vérifiez l’équipe de l’intervention dans Mon travail.', 'Tcheke ekip travay la nan Travay mwen.', 'راجع فريق العمل في عملي.'),
  },
  business_team_mention: {
    title: t('A teammate mentioned you', 'Un compañero te mencionó', 'Un collègue vous a mentionné', 'Yon kolèg mansyone w', 'أشار إليك أحد زملائك'),
    body: t('You were mentioned in a job note. Open My work to read it.', 'Te mencionaron en una nota de trabajo. Abre Mi trabajo para leerla.', 'Vous avez été mentionné dans une note d’intervention. Ouvrez Mon travail pour la lire.', 'Yo mansyone w nan yon nòt travay. Louvri Travay mwen pou li l.', 'تمت الإشارة إليك في ملاحظة عمل. افتح عملي لقراءتها.'),
  },
  business_coverage_claimed: {
    title: t('A shift cover needs approval', 'Una cobertura de turno necesita aprobación', 'Un remplacement de quart attend une approbation', 'Yon ranplasman ekip bezwen apwobasyon', 'تغطية وردية تحتاج إلى موافقة'),
    body: t('A teammate offered to cover a shift. Approve or decline it.', 'Un compañero se ofreció a cubrir un turno. Apruébalo o recházalo.', 'Un collègue propose de remplacer un quart. Approuvez ou refusez.', 'Yon kolèg ofri ranplase yon ekip. Apwouve oswa refize.', 'عرض أحد الزملاء تغطية وردية. وافق أو ارفض.'),
  },
  business_coverage_decided: {
    title: t('A shift cover was decided', 'Se decidió una cobertura de turno', 'Un remplacement de quart a été décidé', 'Yo pran desizyon sou yon ranplasman ekip', 'تم البت في تغطية وردية'),
    body: t('Open My work to see whether it was approved and your schedule.', 'Abre Mi trabajo para ver si se aprobó y tu horario.', 'Ouvrez Mon travail pour voir s’il a été approuvé et votre planning.', 'Louvri Travay mwen pou wè si yo apwouve l ak orè ou.', 'افتح عملي لمعرفة ما إذا تمت الموافقة عليها ولرؤية جدولك.'),
  },
  // G5-R13 (slice B, D-1838): a teammate asks for cover: every other
  // active member hears about it, not only the manager.
  business_coverage_requested: {
    title: t('A teammate needs a shift covered', 'Un compañero necesita que cubran su turno', 'Un collègue cherche un remplaçant pour son quart', 'Yon kolèg bezwen yon moun pou kouvri ekip li', 'أحد الزملاء يحتاج إلى من يغطي ورديته'),
    body: t('A teammate asked for cover. Open My work to claim it.', 'Un compañero pidió cobertura. Abre Mi trabajo para tomarla.', 'Un collègue demande un remplacement. Ouvrez Mon travail pour le prendre.', 'Yon kolèg mande ranplasman. Louvri Travay mwen pou pran li.', 'طلب أحد الزملاء تغطية. افتح عملي لتتولاها.'),
  },
  // G5-R11/R12 (slice B, D-1838): the swap chain: target asked, target
  // answered (manager + requester hear), decision made, request expired.
  business_shift_swap_requested: {
    title: t('A teammate asked to swap shifts', 'Un compañero pidió intercambiar turnos', 'Un collègue demande un échange de quarts', 'Yon kolèg mande echanje ekip', 'طلب أحد الزملاء تبديل الورديات'),
    body: t('You were named as the swap target. Accept or decline in My work.', 'Te nombraron como objetivo del intercambio. Acepta o rechaza en Mi trabajo.', 'Vous êtes la cible de l’échange. Acceptez ou refusez dans Mon travail.', 'Yo chwazi w kòm sib echanj la. Aksepte oswa refize nan Travay mwen.', 'تم تسميتك كطرف في التبديل. اقبل أو ارفض في عملي.'),
  },
  business_shift_swap_target_accepted: {
    title: t('A swap target accepted', 'El objetivo del intercambio aceptó', 'La cible de l’échange a accepté', 'Sib echanj la aksepte', 'قبل طرف التبديل'),
    body: t('A teammate accepted a shift swap. Approve or decline it in the schedule.', 'Un compañero aceptó un intercambio de turno. Apruébalo o recházalo en el horario.', 'Un collègue a accepté un échange de quart. Approuvez ou refusez dans le planning.', 'Yon kolèg aksepte yon echanj ekip. Apwouve oswa refize nan orè a.', 'قبل أحد الزملاء تبديل وردية. وافق أو ارفض في الجدول.'),
  },
  business_shift_swap_target_declined: {
    title: t('A swap target declined', 'El objetivo del intercambio rechazó', 'La cible de l’échange a refusé', 'Sib echanj la refize', 'رفض طرف التبديل'),
    body: t('A teammate declined your shift swap request.', 'Un compañero rechazó tu solicitud de intercambio de turno.', 'Un collègue a refusé votre demande d’échange de quart.', 'Yon kolèg refize demann echanj ekip ou.', 'رفض أحد الزملاء طلب تبديل ورديتك.'),
  },
  business_shift_swap_decided: {
    title: t('A shift swap was decided', 'Se decidió un intercambio de turno', 'Un échange de quarts a été décidé', 'Yo pran desizyon sou yon echanj ekip', 'تم البت في تبديل وردية'),
    body: t('Open My work to see the decision and your schedule.', 'Abre Mi trabajo para ver la decisión y tu horario.', 'Ouvrez Mon travail pour voir la décision et votre planning.', 'Louvri Travay mwen pou wè desizyon an ak orè ou.', 'افتح عملي لرؤية القرار وجدولك.'),
  },
  business_shift_swap_expired: {
    title: t('A shift swap expired', 'Un intercambio de turno venció', 'Un échange de quarts a expiré', 'Yon echanj ekip ekspire', 'انتهت صلاحية تبديل وردية'),
    body: t('A shift swap request expired because its shift passed.', 'Una solicitud de intercambio de turno venció porque su turno ya pasó.', 'Une demande d’échange de quart a expiré car son quart est passé.', 'Yon demann echanj ekip ekspire paske ekip la pase.', 'انتهت صلاحية طلب تبديل وردية لأن موعد ورديته قد مر.'),
  },
  business_job_follow_up: {
    title: t('A job needs a follow-up', 'Un trabajo necesita seguimiento', 'Une intervention nécessite un suivi', 'Yon travay bezwen yon swivi', 'عمل يحتاج إلى متابعة'),
    body: t('The completion record asks for a follow-up visit or call.', 'El registro de finalización pide una visita o llamada de seguimiento.', 'Le compte rendu demande une visite ou un appel de suivi.', 'Rapò fen travay la mande yon vizit oswa yon apèl swivi.', 'يطلب سجل الإنجاز زيارة أو مكالمة متابعة.'),
  },
  // D-1865 (G5-R26): the route target is told when a member saves an
  // end-of-shift review, so the review is read the same day.
  business_end_of_shift_review: {
    title: t('{memberName} saved an end-of-shift review', '{memberName} guardó una revisión de fin de turno', '{memberName} a enregistré un bilan de fin de poste', '{memberName} anrejistre yon revizyon fen chanjman', 'حفظ {memberName} مراجعة نهاية المناوبة'),
    body: t('Review it in the owner console. It may list unresolved items for tomorrow.', 'Revísala en la consola del dueño. Puede listar pendientes para mañana.', 'Consultez-la dans la console du propriétaire. Elle peut lister des points non résolus pour demain.', 'Revize l nan konsòl pwopriyetè a. Li ka bay lis bagay ki pa rezoud pou demen.', 'راجعها في لوحة المالك. قد تسرد عناصر غير محسومة للغد.'),
  },
  business_feedback_follow_up: {
    title: t('Low customer rating to follow up', 'Calificación baja de un cliente para dar seguimiento', 'Note client basse à suivre', 'Yon kliyan bay yon nòt ki ba, fè swivi', 'تقييم منخفض من عميل يحتاج إلى متابعة'),
    body: t('A customer rated a visit 3 stars or less. Reach out from the owner console.', 'Un cliente calificó una visita con 3 estrellas o menos. Contáctalo desde la consola del dueño.', 'Un client a noté une intervention 3 étoiles ou moins. Contactez-le depuis la console du propriétaire.', 'Yon kliyan bay yon vizit 3 zetwal oswa mwens. Kontakte l nan konsòl pwopriyetè a.', 'قيّم عميل زيارة بثلاث نجوم أو أقل. تواصل معه من لوحة المالك.'),
  },
  // D-475 (285, G5-22): the same low rating, routed to the member who did
  // the visit — the manager copy above tells the reader to use the owner
  // console, which is not the member's surface.
  business_feedback_for_you: {
    title: t('A customer rated your visit 3 stars or less', 'Un cliente calificó tu visita con 3 estrellas o menos', 'Un client a noté votre intervention 3 étoiles ou moins', 'Yon kliyan bay vizit ou a 3 zetwal oswa mwens', 'قيّم عميل زيارتك بثلاث نجوم أو أقل'),
    body: t('See the feedback in My work — the visit may need a follow-up.', 'Consulta los comentarios en Mi trabajo; es posible que la visita necesite seguimiento.', 'Consultez les avis dans Mon travail — la visite peut nécessiter un suivi.', 'Gade fidbak la nan Travay mwen — vizit la ka bezwen yon swivi.', 'اطّلع على الملاحظات في عملي — قد تحتاج الزيارة إلى متابعة.'),
  },
  // Portal Phase 0: clock-out while on break. Params carry who/where;
  // the free-text reason never rides in the notification body.
  business_clock_out_on_break: {
    title: t('Clocked out while on break', 'Salida registrada durante un descanso', 'Départ enregistré pendant une pause', 'Li make soti pandan poz la', 'تم تسجيل المغادرة أثناء الاستراحة'),
    body: t('{memberName} clocked out while on break at {storeName}. Review the punch in My work.', '{memberName} registró su salida durante un descanso en {storeName}. Revisa el registro en Mi trabajo.', '{memberName} a enregistré son départ pendant une pause à {storeName}. Vérifiez le pointage dans Mon travail.', '{memberName} make soti pandan poz la nan {storeName}. Revize anrejistreman an nan Travay mwen.', 'سجّل {memberName} المغادرة أثناء الاستراحة في {storeName}. راجع التسجيل في عملي.'),
  },
  business_shift_handover: {
    title: t('You have a shift handover', 'Tienes una entrega de turno', 'Vous avez une passation de quart', 'Ou gen yon remiz ekip', 'لديك تسليم وردية'),
    body: t('Read the notes and acknowledge them in My work.', 'Lee las notas y confírmalas en Mi trabajo.', 'Lisez les notes et confirmez-les dans Mon travail.', 'Li nòt yo epi konfime yo nan Travay mwen.', 'اقرأ الملاحظات وأكّد استلامها في عملي.'),
  },
  business_task_assigned_to_you: {
    title: t('Tasks were handed to you', 'Te entregaron tareas', 'Des tâches vous ont été confiées', 'Yo ba w kèk travay', 'تم تسليم مهام إليك'),
    body: t('Open My work to see what moved to you.', 'Abre Mi trabajo para ver lo que pasó a ti.', 'Ouvrez Mon travail pour voir ce qui vous a été confié.', 'Louvri Travay mwen pou wè sa yo ba ou.', 'افتح عملي لرؤية ما انتقل إليك.'),
  },
  // D-1284 (BO-A8/A9): creation notice for a fresh task, and the one-shot
  // due notice the sweeper sends. Both carry the task title in params.
  business_task_created_for_you: {
    title: t('A task was created for you', 'Se creó una tarea para ti', 'Une tâche a été créée pour vous', 'Yo kreye yon travay pou ou', 'تم إنشاء مهمة لك'),
    body: t('"{title}" is due on {due}. Open My work to see it.', '"{title}" vence el {due}. Ábrela en Mi trabajo.', '« {title} » est à rendre pour le {due}. Ouvrez Mon travail pour la voir.', '"{title}" ap fèt pou {due}. Louvri Travay mwen pou wè l.', 'يستحق "{title}" في {due}. افتح عملي لرؤيته.'),
  },
  // BO-B13: a guide/policy was published for the team.
  business_team_document_published: {
    title: t('A team document was published', 'Se publicó un documento del equipo', 'Un document d’équipe a été publié', 'Yo pibliye yon dokiman ekip', 'تم نشر مستند للفريق'),
    body: t('"{title}" is ready. Open My work to read and acknowledge it.', '"{title}" está listo. Abre Mi trabajo para leerlo y confirmarlo.', '« {title} » est prêt. Ouvrez Mon travail pour le lire et le confirmer.', '"{title}" pare. Louvri Travay mwen pou w li l epi konfime l.', '"{title}" جاهز. افتح عملي لقراءته وتأكيده.'),
  },
  business_task_due: {
    title: t('A task is due', 'Una tarea venció', 'Une tâche est à rendre', 'Yon travay rive nan dat li', 'حان موعد مهمة'),
    body: t('"{title}" is due. Open My work to finish it.', '"{title}" venció. Ábrela en Mi trabajo para terminarla.', '« {title} » est à rendre. Ouvrez Mon travail pour la terminer.', '"{title}" rive nan dat li. Louvri Travay mwen pou fini l.', 'حان موعد "{title}". افتح عملي لإنهائه.'),
  },
  business_delegation_proposed: {
    title: t('A teammate asked you to cover', 'Un compañero te pidió que lo cubras', 'Un collègue vous demande de le remplacer', 'Yon kolèg mande w ranplase l', 'طلب منك أحد الزملاء أن تنوب عنه'),
    body: t('Accept or decline the absence cover in My work.', 'Acepta o rechaza la cobertura de ausencia en Mi trabajo.', 'Acceptez ou refusez le remplacement dans Mon travail.', 'Aksepte oswa refize ranplasman an nan Travay mwen.', 'اقبل أو ارفض النيابة في عملي.'),
  },
  business_delegation_answered: {
    title: t('Your absence cover was answered', 'Respondieron a tu cobertura de ausencia', 'Votre demande de remplacement a reçu une réponse', 'Yo reponn demann ranplasman ou', 'تم الرد على طلب النيابة'),
    body: t('Open My work to see the answer.', 'Abre Mi trabajo para ver la respuesta.', 'Ouvrez Mon travail pour voir la réponse.', 'Louvri Travay mwen pou wè repons lan.', 'افتح عملي لرؤية الرد.'),
  },
  business_delegation_visits: {
    title: t('Visits need a new assignee', 'Hay visitas que necesitan otro responsable', 'Des interventions doivent être réattribuées', 'Kèk vizit bezwen yon lòt moun', 'زيارات تحتاج إلى مسؤول جديد'),
    body: t('{count} visit(s) fall in a team member’s absence. Reassign them.', '{count} visita(s) caen durante la ausencia de un miembro. Reasígnalas.', '{count} intervention(s) tombent pendant l’absence d’un membre. Réattribuez-les.', '{count} vizit tonbe pandan yon manm absan. Bay yon lòt moun yo.', '{count} زيارة تقع خلال غياب أحد الأعضاء. أعد إسنادها.'),
  },
  business_member_left: {
    title: t('A team member left', 'Un miembro del equipo se fue', 'Un membre de l’équipe est parti', 'Yon manm ekip la kite', 'غادر أحد أعضاء الفريق'),
    body: t('Their open work moved to a manager. Review the team page.', 'Su trabajo pendiente pasó a un gerente. Revisa la página del equipo.', 'Son travail en cours a été confié à un responsable. Consultez la page de l’équipe.', 'Travay li te genyen an ale bay yon manadjè. Gade paj ekip la.', 'انتقل عمله المفتوح إلى مدير. راجع صفحة الفريق.'),
  },
  property_assigned: {
    title: t('New property assignment', 'Nueva asignación de propiedad', 'Nouvelle affectation de propriété', 'Nouvo asiyasyon pwopriyete', 'تعيين عقار جديد'),
    body: t('You were assigned to {property}.', 'Se te asignó a {property}.', 'Vous avez été affecté à {property}.', 'Yo asiyen w nan {property}.', 'تم تعيينك في {property}.'),
  },
  property_manager_changed: {
    title: t('Property handed over', 'Propiedad transferida', 'Propriété transférée', 'Pwopriyete transfere', 'تم تسليم العقار'),
    body: t('{property} now has a new manager.', '{property} ahora tiene un nuevo administrador.', '{property} a maintenant un nouveau gestionnaire.', '{property} gen yon nouvo manadjè kounye a.', 'لدى {property} مدير جديد الآن.'),
  },
  property_transferred: {
    title: t('Property transferred', 'Propiedad transferida a otro negocio', 'Propriété transférée à une autre entreprise', 'Pwopriyete transfere nan yon lòt biznis', 'تم نقل العقار إلى نشاط تجاري آخر'),
    body: t('{property} moved to another business of yours, with its open work and converted jobs.', '{property} se trasladó a otro negocio tuyo, con su trabajo abierto y sus trabajos convertidos.', '{property} a été transférée vers une autre de vos entreprises, avec ses travaux ouverts et ses tâches converties.', '{property} te deplase nan yon lòt biznis ou, ak travay ki ouvè yo ak travay ki konvèti yo.', 'نُقل {property} إلى نشاط تجاري آخر لك، مع أعماله المفتوحة ومهامه المحوّلة.'),
  },
  property_contact_updated: {
    title: t('Your property contact changed', 'Cambió tu contacto de la propiedad', 'Votre contact pour la propriété a changé', 'Kontak pwopriyete ou chanje', 'تغيّر جهة الاتصال الخاصة بعقارك'),
    body: t('Your management contact for {property} changed. Open requests continue as before.', 'Tu contacto de administración para {property} cambió. Las solicitudes abiertas siguen igual.', 'Votre contact de gestion pour {property} a changé. Les demandes ouvertes continuent.', 'Kontak jesyon w pou {property} chanje. Demann ki ouvè yo kontinye.', 'تغيّرت جهة الإدارة لعقار {property}. تستمر الطلبات المفتوحة كما هي.'),
  },
  property_access_revoked: {
    title: t('Property access ended', 'Acceso a la propiedad finalizado', 'Accès à la propriété terminé', 'Aksè pwopriyete fini', 'انتهى الوصول إلى العقار'),
    body: t('Your access to {property} ended. Return any keys you hold.', 'Tu acceso a {property} terminó. Devuelve las llaves que tengas.', 'Votre accès à {property} a pris fin. Rendez les clés que vous détenez.', 'Aksè w nan {property} fini. Remèt kle ou genyen yo.', 'انتهى وصولك إلى {property}. أعد أي مفاتيح لديك.'),
  },
  property_approval_requested: {
    title: t('Repair needs your approval', 'Una reparación necesita tu aprobación', 'Une réparation nécessite votre approbation', 'Yon reparasyon bezwen apwobasyon w', 'إصلاح يحتاج إلى موافقتك'),
    body: t('{title} at {property} is over your approval limit.', '{title} en {property} supera tu límite de aprobación.', '{title} à {property} dépasse votre seuil d’approbation.', '{title} nan {property} depase limit apwobasyon w.', '{title} في {property} يتجاوز حد موافقتك.'),
  },
  property_approval_decided: {
    title: t('Owner decision received', 'Decisión del propietario recibida', 'Décision du propriétaire reçue', 'Desizyon pwopriyetè a rive', 'وصل قرار المالك'),
    body: t('The owner decided on {title} at {property}.', 'El propietario decidió sobre {title} en {property}.', 'Le propriétaire a statué sur {title} à {property}.', 'Pwopriyetè a deside sou {title} nan {property}.', 'قرر المالك بشأن {title} في {property}.'),
  },
  property_invoice_decided: {
    title: t('Over-limit invoice decided', 'Factura sobre el límite decidida', 'Facture au-dessus du plafond décidée', 'Fakti ki depase limit la deside', 'تم البت في فاتورة تجاوزت الحد'),
    body: t('An invoice for {property} over the agreed limit was decided. Open the console to review it.', 'Se decidió una factura de {property} que superaba el límite acordado. Abre la consola para revisarla.', 'Une facture de {property} au-dessus du plafond convenu a été décidée. Ouvrez la console pour la vérifier.', 'Yo deside yon fakti pou {property} ki te depase limit yo te dakò a. Louvri konsole la pou revize l.', 'تم البت في فاتورة تخص {property} تجاوزت الحد المتفق عليه. افتح وحدة التحكم لمراجعتها.'),
  },
  property_entry_scheduled: {
    title: t('Choose a visit time', 'Elige un horario de visita', 'Choisissez une heure de visite', 'Chwazi yon lè pou vizit la', 'اختر موعد الزيارة'),
    body: t('Pick a time for us to enter for {title}.', 'Elige un horario para entrar por {title}.', 'Choisissez quand nous pouvons entrer pour {title}.', 'Chwazi ki lè nou ka antre pou {title}.', 'اختر وقتاً لدخولنا من أجل {title}.'),
  },
  property_entry_window_selected: {
    title: t('Visit time chosen', 'Horario de visita elegido', 'Heure de visite choisie', 'Lè vizit la chwazi', 'تم اختيار موعد الزيارة'),
    body: t('The occupant chose a visit time for {title}.', 'El ocupante eligió un horario para {title}.', 'L’occupant a choisi une heure pour {title}.', 'Lokatè a chwazi yon lè pou {title}.', 'اختار الساكن موعداً لـ {title}.'),
  },
  property_request_status: {
    title: t('Your repair has an update', 'Tu reparación tiene una actualización', 'Votre réparation a été mise à jour', 'Reparasyon ou gen yon mizajou', 'هناك تحديث بشأن الإصلاح الخاص بك'),
    body: t('There is an update on your repair: {title}.', 'Hay una actualización sobre tu reparación: {title}.', 'Une mise à jour concerne votre réparation : {title}.', 'Gen yon mizajou sou reparasyon ou: {title}.', 'هناك تحديث بشأن الإصلاح الخاص بك: {title}.'),
  },
  property_emergency: {
    title: t('Emergency at a property', 'Emergencia en una propiedad', 'Urgence dans une propriété', 'Ijans nan yon pwopriyete', 'حالة طارئة في عقار'),
    body: t('Emergency: {title}. Respond now.', 'Emergencia: {title}. Responde ahora.', 'Urgence : {title}. Intervenez maintenant.', 'Ijans: {title}. Reponn kounye a.', 'طارئ: {title}. استجب الآن.'),
  },
  property_incident_summary: {
    title: t('Incident summary shared', 'Resumen de incidente compartido', 'Résumé d’incident partagé', 'Rezime ensidan pataje', 'تمت مشاركة ملخص الحادث'),
    body: t('Your manager shared a summary of {title} at {property}.', 'Tu administrador compartió un resumen de {title} en {property}.', 'Votre gestionnaire a partagé un résumé de {title} à {property}.', 'Manadjè w pataje yon rezime {title} nan {property}.', 'شارك مديرك ملخصاً لـ {title} في {property}.'),
  },
  property_maintenance_due: {
    title: t('Maintenance overdue', 'Mantenimiento vencido', 'Entretien en retard', 'Antretyen an reta', 'صيانة متأخرة'),
    body: t('{title} is past due.', '{title} está vencido.', '{title} est en retard.', '{title} an reta.', '{title} متأخر عن موعده.'),
  },
  property_sla_breach: {
    title: t('Maintenance deadline missed', 'Se venció el plazo de mantenimiento', 'Délai d’entretien dépassé', 'Dat limit antretyen an pase', 'تم تجاوز الموعد النهائي للصيانة'),
    body: t('{title} missed its maintenance deadline.', '{title} no cumplió su plazo de mantenimiento.', '{title} a dépassé son délai d’entretien.', '{title} rate dat limit antretyen li.', 'تجاوز {title} الموعد النهائي للصيانة.'),
  },
  property_sla_breach_realert: {
    title: t('Reminder: maintenance deadline missed', 'Recordatorio: se venció el plazo de mantenimiento', 'Rappel : délai d’entretien dépassé', 'Rapèl: dat limit antretyen an pase', 'تذكير: تم تجاوز الموعد النهائي للصيانة'),
    body: t('{title} is still past its maintenance deadline.', '{title} sigue vencido.', '{title} est toujours en retard.', '{title} toujou an reta.', 'ما زال {title} متجاوزاً الموعد النهائي للصيانة.'),
  },
  property_budget_over: {
    title: t('Over budget', 'Presupuesto excedido', 'Budget dépassé', 'Bidjè depase', 'تجاوز الميزانية'),
    body: t('{property} is over its monthly maintenance budget.', '{property} superó su presupuesto mensual de mantenimiento.', '{property} dépasse son budget d’entretien mensuel.', '{property} depase bidjè antretyen chak mwa li.', 'تجاوز {property} ميزانية الصيانة الشهرية.'),
  },
  restaurant_pickup_unclaimed: {
    title: t('Pickup waiting', 'Pedido esperando', 'Commande en attente', 'Kòmand ap tann', 'طلب ينتظر الاستلام'),
    body: t('Order {queue} has not been picked up.', 'El pedido {queue} no se ha recogido.', 'La commande {queue} n’a pas été récupérée.', 'Yo poko vin chèche kòmand {queue}.', 'لم يُستلم الطلب {queue} بعد.'),
  },
  restaurant_order_transfer_requested: {
    title: t('Order transfer request', 'Solicitud de traslado de pedido', 'Demande de transfert de commande', 'Demann transfè kòmand', 'طلب نقل طلبية'),
    body: t('Another store wants to move order {queue} to you.', 'Otra tienda quiere pasarte el pedido {queue}.', 'Un autre magasin veut vous transférer la commande {queue}.', 'Yon lòt magazen vle voye kòmand {queue} ba ou.', 'متجر آخر يريد نقل الطلب {queue} إليك.'),
  },
  restaurant_order_transfer_decided: {
    title: t('Transfer answered', 'Traslado respondido', 'Transfert traité', 'Transfè a gen repons', 'تم الرد على النقل'),
    body: t('The other store answered the transfer for order {queue}.', 'La otra tienda respondió al traslado del pedido {queue}.', 'L’autre magasin a répondu pour la commande {queue}.', 'Lòt magazen an reponn pou kòmand {queue}.', 'ردّ المتجر الآخر على نقل الطلب {queue}.'),
  },
  restaurant_order_moved: {
    title: t('Your order moved', 'Tu pedido cambió de tienda', 'Votre commande a changé de magasin', 'Kòmand ou chanje magazen', 'تم نقل طلبك'),
    body: t('Your order is now being prepared at another location. Check the pickup address.', 'Tu pedido se prepara ahora en otra tienda. Revisa la dirección de recogida.', 'Votre commande est préparée dans un autre magasin. Vérifiez l’adresse de retrait.', 'Kòmand ou ap prepare nan yon lòt kote. Tcheke adrès pou vin chèche l.', 'يتم تحضير طلبك الآن في فرع آخر. تحقق من عنوان الاستلام.'),
  },
  restaurant_equipment_down: {
    title: t('Equipment down', 'Equipo fuera de servicio', 'Équipement en panne', 'Ekipman an pàn', 'معدات معطلة'),
    body: t('{equipment} was reported down.', 'Se reportó {equipment} fuera de servicio.', '{equipment} a été signalé en panne.', 'Yo siyale {equipment} an pàn.', 'تم الإبلاغ عن تعطل {equipment}.'),
  },
  restaurant_location_emergency_closed: {
    title: t('Store closed', 'Tienda cerrada', 'Magasin fermé', 'Magazen fèmen', 'تم إغلاق المتجر'),
    body: t('{location} closed for an emergency.', '{location} cerró por una emergencia.', '{location} a fermé en urgence.', '{location} fèmen pou yon ijans.', 'أُغلق {location} بسبب حالة طارئة.'),
  },
  restaurant_closure_customer_notice: {
    title: t('Store closed while your order was open', 'Tienda cerrada con tu pedido abierto', 'Magasin fermé pendant que votre commande était ouverte', 'Magazen fèmen pandan kòmand ou te louvri', 'أُغلق المتجر بينما كان طلبك مفتوحًا'),
    body: t('Your order #{queue} at {location} is affected by an emergency closure. {message}', 'Tu pedido #{queue} en {location} se ve afectado por un cierre de emergencia. {message}', 'Votre commande nº {queue} à {location} est touchée par une fermeture d’urgence. {message}', 'Kòmand ou #{queue} nan {location} afekte pa yon fèmti ijans. {message}', 'طلبك رقم {queue} في {location} متأثر بإغلاق طارئ. {message}'),
  },
  restaurant_stock_notice: {
    title: t('Stock notice', 'Aviso de inventario', 'Alerte de stock', 'Avi sou stòk', 'إشعار مخزون'),
    body: t('A teammate flagged stock at {location}.', 'Un compañero marcó un aviso de inventario en {location}.', 'Un collègue a signalé le stock à {location}.', 'Yon kolèg siyale stòk nan {location}.', 'أبلغ زميل عن المخزون في {location}.'),
  },
  restaurant_ticket_transferred: {
    title: t('Ticket handed to you', 'Ticket asignado a ti', 'Ticket qui vous est confié', 'Tikè ba ou', 'تم تسليمك تذكرة'),
    body: t('You now own ticket {queue}.', 'Ahora tienes el ticket {queue}.', 'Le ticket {queue} est maintenant à vous.', 'Tikè {queue} se pou ou kounye a.', 'التذكرة {queue} أصبحت مسؤوليتك.'),
  },
  restaurant_substitution_request: {
    title: t('Substitution question', 'Pregunta de sustitución', 'Question de remplacement', 'Kesyon sou ranplasman', 'سؤال عن بديل'),
    body: t('An item is out. Is {item} OK instead?', 'Un artículo se agotó. ¿Te sirve {item}?', 'Un article manque. {item} vous convient-il ?', 'Yon atik fini. Èske {item} bon pou ou?', 'نفد صنف. هل يناسبك {item} بدلاً منه؟'),
  },
  restaurant_order_issue_escalated: {
    title: t('Order issue escalated', 'Problema de pedido escalado', 'Problème de commande transmis', 'Pwoblèm kòmand monte', 'تم تصعيد مشكلة طلب'),
    body: t('Order {queue} needs a manager.', 'El pedido {queue} necesita un gerente.', 'La commande {queue} nécessite un responsable.', 'Kòmand {queue} bezwen yon manadjè.', 'الطلب {queue} يحتاج إلى مدير.'),
  },
  restaurant_order_late: {
    title: t('Order running late', 'Pedido retrasado', 'Commande en retard', 'Kòmand an reta', 'طلب متأخر'),
    body: t('Order {queue} is past its promised time.', 'El pedido {queue} pasó su hora prometida.', 'La commande {queue} a dépassé l’heure promise.', 'Kòmand {queue} depase lè yo te pwomèt la.', 'تجاوز الطلب {queue} الوقت الموعود.'),
  },
  restaurant_incident_assigned: {
    title: t('Incident assigned', 'Incidente asignado', 'Incident attribué', 'Ensidan asiyen', 'تم إسناد حادث'),
    body: t('You own the follow-up for {title}.', 'Tienes el seguimiento de {title}.', 'Vous êtes responsable du suivi de {title}.', 'Ou responsab swivi {title}.', 'أنت مسؤول عن متابعة {title}.'),
  },
  restaurant_support_case_update: {
    title: t('Support case update', 'Actualización del caso de soporte', 'Mise à jour du dossier', 'Mizajou dosye sipò', 'تحديث حالة الدعم'),
    body: t('There is an update on a restaurant support case.', 'Hay una actualización en un caso de soporte del restaurante.', 'Il y a une mise à jour sur un dossier de support du restaurant.', 'Gen yon mizajou sou yon dosye sipò restoran.', 'يوجد تحديث في حالة دعم مطعم.'),
  },
  restaurant_access_change_handoff: {
    title: t('Shift ended by access change', 'Turno cerrado por cambio de acceso', 'Service terminé suite à un changement d’accès', 'Chif fini akoz chanjman aksè', 'انتهت الوردية بسبب تغيير الصلاحيات'),
    body: t('A teammate lost access to {location}; their tickets were released.', 'Un compañero perdió acceso a {location}; sus tickets se liberaron.', 'Un collègue a perdu l’accès à {location} ; ses tickets ont été libérés.', 'Yon kolèg pèdi aksè nan {location}; tikè l yo lage.', 'فقد زميل الوصول إلى {location}؛ تم تحرير تذاكره.'),
  },
};

module.exports = { businessTeamNotifications, BUSINESS_TEAM_NOTIFICATION_TYPES: Object.keys(businessTeamNotifications) };

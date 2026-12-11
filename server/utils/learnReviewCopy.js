'use strict';
const t = (en, es, fr, ht, ar) => ({ en, es, fr, ht, ar });
const videoModerated = t(
  'This video was removed by moderation and cannot be submitted to this guide.',
  'Este vídeo fue retirado por moderación y no se puede enviar a esta guía.',
  'Cette vidéo a été retirée par la modération et ne peut pas être proposée pour ce guide.',
  'Moderasyon retire videyo sa a. Ou pa ka soumèt li pou gid sa a.',
  'أزيل هذا الفيديو بقرار من الإشراف ولا يمكن تقديمه لهذا الدليل.');
const moderationActionFailed = t(
  'Could not save the moderation decision. Please try again.',
  'No se pudo guardar la decisión de moderación. Inténtalo de nuevo.',
  'Impossible d’enregistrer la décision de modération. Réessayez.',
  'Nou pa t ka anrejistre desizyon moderasyon an. Tanpri eseye ankò.',
  'تعذّر حفظ قرار الإشراف. حاول مرة أخرى.');
const flagNotFound = t("Video flag not found.","No se encontró el reporte del vídeo.","Signalement de vidéo introuvable.","Nou pa jwenn rapò videyo a.","لم يُعثر على بلاغ الفيديو.");
const flagAlreadyDecided = t("This video flag was already reviewed.","Este reporte del vídeo ya se revisó.","Ce signalement de vidéo a déjà été examiné.","Yo deja revize rapò videyo sa a.","تمت مراجعة بلاغ الفيديو هذا مسبقًا.");
const guideNotFound = t("Guide not found.","No se encontró la guía.","Guide introuvable.","Nou pa jwenn gid la.","لم يُعثر على الدليل.");
const videoDuplicate = t("This video is already on this guide.","Este vídeo ya está en esta guía.","Cette vidéo figure déjà dans ce guide.","Videyo sa a deja nan gid sa a.","هذا الفيديو موجود بالفعل في هذا الدليل.");
exports.moderationLabels = Object.fromEntries(['en','es','fr','ht','ar'].map(lang => [lang, {
  flagNotFound: flagNotFound[lang], flagAlreadyDecided: flagAlreadyDecided[lang], guideNotFound: guideNotFound[lang], videoDuplicate: videoDuplicate[lang], videoModerated: videoModerated[lang], moderationActionFailed: moderationActionFailed[lang],
}]));
exports.learnReviewNotifications = {
  learn_video_review_received: {
    title: t('Learn video submitted for review', 'Vídeo de Learn enviado para revisión', 'Vidéo Learn proposée à la modération', 'Videyo Learn soumèt pou revizyon', 'تم تقديم فيديو Learn للمراجعة'),
    body: t('A video was submitted to a guide. Open the review queue before its 24-hour publication window.',
      'Se ha enviado un vídeo a una guía. Abre la cola de revisión antes de su plazo de publicación de 24 horas.',
      'Une vidéo a été proposée pour un guide. Consultez la file de modération avant le délai de publication de 24 heures.',
      'Yo soumèt yon videyo pou yon gid. Louvri lis revizyon an anvan delè piblikasyon 24 èdtan an.',
      'تم تقديم فيديو لدليل. افتح قائمة المراجعة قبل موعد نشره بعد 24 ساعة.'),
  },
  learn_video_review_overdue: {
    title: t('Learn video review window reached', 'Plazo de revisión de vídeo de Learn alcanzado', 'Délai de modération d’une vidéo Learn atteint', 'Delè revizyon videyo Learn rive', 'انقضت مهلة مراجعة فيديو Learn'),
    body: t('A submission reached its 24-hour review window. Check the review queue and publication status.',
      'Un envío alcanzó su plazo de revisión de 24 horas. Comprueba la cola de revisión y el estado de publicación.',
      'Une proposition a atteint son délai de modération de 24 heures. Vérifiez la file et son statut de publication.',
      'Yon soumisyon rive nan delè revizyon 24 èdtan li a. Tcheke lis revizyon an ak estati piblikasyon an.',
      'بلغ تقديم الفيديو مهلة المراجعة البالغة 24 ساعة. تحقّق من قائمة المراجعة وحالة النشر.'),
  },
  // Slice B (D-1295): the old mentor learns a reassignment revoked their access.
  learn_mentor_reassigned: {
    title: t('A learner reassigned to another mentor', 'Un estudiante se reasignó a otro mentor', 'Un apprenant a changé de mentor', 'Yon aprenan chanje mantò', 'أعاد متعلم تعيين نفسه إلى مرشد آخر'),
    body: t('A learner you mentored reassigned to another mentor. Your access to their learning data was revoked.',
      'Un estudiante al que asesorabas se reasignó a otro mentor. Tu acceso a sus datos de aprendizaje fue revocado.',
      'Un apprenant que vous suiviez a changé de mentor. Votre accès à ses données d’apprentissage a été révoqué.',
      'Yon aprenan ou te ap gide chanje mantò. Aksè ou te genyen nan done aprantisaj li yo te revoke.',
      'أعاد متعلم كنت ترشده تعيين نفسه إلى مرشد آخر. تم إلغاء وصولك إلى بيانات تعلّمه.'),
  },
  // Slice B (D-1298): the mentor learns a learner asked for a check-in.
  learn_mentor_checkin_requested: {
    title: t('A learner asked for a mentor check-in', 'Un estudiante pidió una revisión con su mentor', 'Un apprenant a demandé un point avec son mentor', 'Yon aprenan mande yon tchèk avèk mantò li', 'طلب متعلم لقاء متابعة مع مرشده'),
    body: t('A learner you mentor asked for a first-week check-in. Confirm it from your mentor check-ins.',
      'Un estudiante al que asesoras pidió una revisión de la primera semana. Confírmala desde tus revisiones de mentor.',
      'Un apprenant que vous suivez a demandé un point de première semaine. Confirmez-le depuis vos points de mentor.',
      'Yon aprenan ou ap gide mande yon tchèk premye semèn. Konfime li nan lis tchèk mantò ou yo.',
      'طلب متعلم ترشده لقاء متابعة للأسبوع الأول. أكّده من قائمة لقاءات المرشد الخاصة بك.'),
  },
  // Slice B (D-1296): the mentor learns a learner exited and their access ended.
  learn_program_exit_mentor: {
    title: t('A learner left their program', 'Un estudiante dejó su programa', 'Un apprenant a quitté son programme', 'Yon aprenan kite pwogram li', 'غادر متعلم برنامجه'),
    body: t('A learner you mentor exited their program. Their scheduled sessions with you were cancelled and your access to their learning data was revoked.',
      'Un estudiante al que asesoras dejó su programa. Sus sesiones programadas contigo se cancelaron y tu acceso a sus datos de aprendizaje fue revocado.',
      'Un apprenant que vous suivez a quitté son programme. Ses sessions prévues avec vous ont été annulées et votre accès à ses données d’apprentissage a été révoqué.',
      'Yon aprenan ou ap gide kite pwogram li. Sesyon li te gen avè ou yo anile epi aksè ou te genyen nan done aprantisaj li yo te revoke.',
      'غادر متعلم ترشده برنامجه. تم إلغاء جلساته المجدولة معك وإلغاء وصولك إلى بيانات تعلّمه.'),
  },
  // Slice B (D-1296): the assessor learns a learner exited.
  learn_program_exit_assessor: {
    title: t('A learner left their program', 'Un estudiante dejó su programa', 'Un apprenant a quitté son programme', 'Yon aprenan kite pwogram li', 'غادر متعلم برنامجه'),
    body: t('A learner you assess exited their program. Their open assessments stay open for you to decide or withdraw.',
      'Un estudiante al que evalúas dejó su programa. Sus evaluaciones abiertas siguen abiertas para que las decidas o las retires.',
      'Un apprenant que vous évaluez a quitté son programme. Ses évaluations ouvertes restent ouvertes pour que vous les tranchiez ou les retiriez.',
      'Yon aprenan ou ap evalye kite pwogram li. Evalyasyon li ki louvri yo rete louvri pou ou deside oswa retire yo.',
      'غادر متعلم تقيّمه برنامجه. تظل تقييماته المفتوحة مفتوحة لتقرر فيها أو تسحبها.'),
  },
  // G16-A1 (slice 2): the mentor learns a learner booked a session.
  learn_session_booked: {
    title: t('A learner booked a session with you', 'Un estudiante reservó una sesión contigo', 'Un apprenant a réservé une session avec vous', 'Yon aprenan rezève yon sesyon avè ou', 'حجز متعلم جلسة معك'),
    body: t('A learner you mentor booked a session. Open Learn to see the time and prepare.',
      'Un estudiante al que asesoras reservó una sesión. Abre Learn para ver la hora y prepararte.',
      'Un apprenant que vous suivez a réservé une session. Ouvrez Learn pour voir l’horaire et vous préparer.',
      'Yon aprenan ou ap gide rezève yon sesyon. Louvri Learn pou wè lè a epi prepare ou.',
      'حجز متعلم ترشده جلسة. افتح Learn لعرض الوقت والاستعداد.'),
  },
  // G16-A1 (slice 2): the other party learns a session was cancelled.
  learn_session_cancelled: {
    title: t('A mentoring session was cancelled', 'Se canceló una sesión de mentoría', 'Une session de mentorat a été annulée', 'Yo anile yon sesyon mantora', 'تم إلغاء جلسة إرشاد'),
    body: t('A session on your Learn schedule was cancelled. Open Learn to see the updated schedule.',
      'Se canceló una sesión de tu agenda de Learn. Abre Learn para ver la agenda actualizada.',
      'Une session de votre agenda Learn a été annulée. Ouvrez Learn pour voir l’agenda mis à jour.',
      'Yo anile yon sesyon nan orè Learn ou. Louvri Learn pou wè orè a ki ajou.',
      'تم إلغاء جلسة من جدول Learn الخاص بك. افتح Learn لعرض الجدول المحدّث.'),
  },
  // G16-A1 (slice 2): the learner learns their mentor left feedback.
  learn_feedback_received: {
    title: t('Your mentor left feedback', 'Tu mentor dejó comentarios', 'Votre mentor a laissé un retour', 'Mantò ou kite yon fidbak', 'ترك مرشدك ملاحظات'),
    body: t('Your mentor left feedback on your learning. Open Learn to read it.',
      'Tu mentor dejó comentarios sobre tu aprendizaje. Abre Learn para leerlos.',
      'Votre mentor a laissé un retour sur votre apprentissage. Ouvrez Learn pour le lire.',
      'Mantò ou kite yon fidbak sou aprantisaj ou. Louvri Learn pou li li.',
      'ترك مرشدك ملاحظات على تعلّمك. افتح Learn لقراءتها.'),
  },
  // G16-A1 (slice 2): the assessor learns a learner asked for assessment.
  learn_assessment_requested: {
    title: t('A learner asked you to assess a skill', 'Un estudiante te pidió evaluar una habilidad', 'Un apprenant vous a demandé d’évaluer une compétence', 'Yon aprenan mande ou evalye yon konpetans', 'طلب متعلم منك تقييم مهارة'),
    body: t('A learner you mentor asked you to assess a skill. Open Learn to review the evidence.',
      'Un estudiante al que asesoras te pidió evaluar una habilidad. Abre Learn para revisar la evidencia.',
      'Un apprenant que vous suivez vous a demandé d’évaluer une compétence. Ouvrez Learn pour examiner les preuves.',
      'Yon aprenan ou ap gide mande ou evalye yon konpetans. Louvri Learn pou revize prèv yo.',
      'طلب متعلم ترشده منك تقييم مهارة. افتح Learn لمراجعة الأدلة.'),
  },
  // G16-A1 (slice 2): the learner learns their assessment was decided.
  learn_assessment_decided: {
    title: t('Your assessment was decided', 'Tu evaluación fue decidida', 'Votre évaluation a été tranchée', 'Yo deside evalyasyon ou', 'تم البت في تقييمك'),
    body: t('Your mentor decided your skill assessment. Open Learn to see the outcome.',
      'Tu mentor decidió tu evaluación de habilidad. Abre Learn para ver el resultado.',
      'Votre mentor a tranché votre évaluation de compétence. Ouvrez Learn pour voir le résultat.',
      'Mantò ou deside evalyasyon konpetans ou. Louvri Learn pou wè rezilta a.',
      'قرر مرشدك تقييم مهارتك. افتح Learn لعرض النتيجة.'),
  },
  // G16-A1 (slice 2): the learner learns their assessment was declined.
  learn_assessment_declined: {
    title: t('Your assessment request was declined', 'Tu solicitud de evaluación fue rechazada', 'Votre demande d’évaluation a été déclinée', 'Yo refize demann evalyasyon ou', 'تم رفض طلب التقييم الخاص بك'),
    body: t('Your mentor declined your assessment request. Open Learn to see why.',
      'Tu mentor rechazó tu solicitud de evaluación. Abre Learn para ver el motivo.',
      'Votre mentor a décliné votre demande d’évaluation. Ouvrez Learn pour voir pourquoi.',
      'Mantò ou refize demann evalyasyon ou. Louvri Learn pou wè poukisa.',
      'رفض مرشدك طلب التقييم الخاص بك. افتح Learn لمعرفة السبب.'),
  },
  // G16-A1 (slice 2): the assessor learns their decision was appealed.
  learn_appeal_filed: {
    title: t('A learner appealed your assessment decision', 'Un estudiante apeló tu decisión de evaluación', 'Un apprenant a contesté votre décision d’évaluation', 'Yon aprenan fè apèl kont desizyon evalyasyon ou', 'طعن متعلم في قرار التقييم الخاص بك'),
    body: t('A learner appealed a skill assessment you decided. An admin will review the appeal.',
      'Un estudiante apeló una evaluación de habilidad que decidiste. Un administrador revisará la apelación.',
      'Un apprenant a contesté une évaluation de compétence que vous avez tranchée. Un administrateur examinera le recours.',
      'Yon aprenan fè apèl kont yon evalyasyon konpetans ou te deside. Yon administratè pral revize apèl la.',
      'طعن متعلم في تقييم مهارة قررت فيه. سيراجع مسؤول الطعن.'),
  },
  // G16-A1 (slice 2): the learner learns their appeal was decided.
  learn_appeal_decided: {
    title: t('Your assessment appeal was decided', 'Tu apelación de evaluación fue decidida', 'Votre recours d’évaluation a été tranché', 'Yo deside apèl evalyasyon ou', 'تم البت في طعنك على التقييم'),
    body: t('An admin decided your assessment appeal. Open Learn to see the outcome.',
      'Un administrador decidió tu apelación de evaluación. Abre Learn para ver el resultado.',
      'Un administrateur a tranché votre recours d’évaluation. Ouvrez Learn pour voir le résultat.',
      'Yon administratè deside apèl evalyasyon ou. Louvri Learn pou wè rezilta a.',
      'قرر مسؤول طعنك على التقييم. افتح Learn لعرض النتيجة.'),
  },
  // G16-A1 (slice 2, G16-A2): a learning reminder is due.
  learn_reminder_due: {
    title: t('You have a learning reminder', 'Tienes un recordatorio de aprendizaje', 'Vous avez un rappel d’apprentissage', 'Ou gen yon rapèl aprantisaj', 'لديك تذكير تعلّم'),
    body: t('A learning reminder is due. Open Learn to see what is waiting for you.',
      'Un recordatorio de aprendizaje está pendiente. Abre Learn para ver qué te espera.',
      'Un rappel d’apprentissage est arrivé à échéance. Ouvrez Learn pour voir ce qui vous attend.',
      'Yon rapèl aprantisaj rive nan dat li. Louvri Learn pou wè sa k ap tann ou.',
      'حان موعد تذكير تعلّم. افتح Learn لعرض ما ينتظرك.'),
  },
  // G16-A1 (slice 2): cohort members learn about a new announcement.
  learn_cohort_announcement: {
    title: t('New announcement in your cohort', 'Nuevo anuncio en tu cohorte', 'Nouvelle annonce dans votre cohorte', 'Nouvo anons nan kowòt ou', 'إعلان جديد في مجموعتك'),
    body: t('Your cohort has a new announcement. Open Learn to read it.',
      'Tu cohorte tiene un nuevo anuncio. Abre Learn para leerlo.',
      'Votre cohorte a une nouvelle annonce. Ouvrez Learn pour la lire.',
      'Kowòt ou gen yon nouvo anons. Louvri Learn pou li li.',
      'لدى مجموعتك إعلان جديد. افتح Learn لقراءته.'),
  },
  // G16-A1 (slice 2): the learner learns their application was handed off.
  learn_handoff_created: {
    title: t('Your application was handed off', 'Tu solicitud fue transferida', 'Votre candidature a été transmise', 'Yo voye aplikasyon ou', 'تم تحويل طلبك'),
    body: t('Your application was submitted with your verified Learn progress attached. Open Learn to track it.',
      'Tu solicitud se envió con tu progreso verificado de Learn adjunto. Abre Learn para seguirla.',
      'Votre candidature a été envoyée avec vos progrès Learn vérifiés en pièce jointe. Ouvrez Learn pour la suivre.',
      'Yo soumèt aplikasyon ou ak pwogrè Learn verifye ou tache. Louvri Learn pou swiv li.',
      'تم تقديم طلبك مع إرفاق تقدّمك الموثّق في Learn. افتح Learn لمتابعته.'),
  },
  // G16-A1 (slice 2): the learner learns their result link is ready.
  learn_result_link_created: {
    title: t('Your application result link is ready', 'Tu enlace de resultado de solicitud está listo', 'Votre lien de résultat de candidature est prêt', 'Lyen rezilta aplikasyon ou pare', 'رابط نتيجة طلبك جاهز'),
    body: t('Your shareable application result link is ready. Open Learn to copy it.',
      'Tu enlace compartible de resultado de solicitud está listo. Abre Learn para copiarlo.',
      'Votre lien partageable de résultat de candidature est prêt. Ouvrez Learn pour le copier.',
      'Lyen rezilta aplikasyon ou ou ka pataje a pare. Louvri Learn pou kopye li.',
      'رابط نتيجة طلبك القابل للمشاركة جاهز. افتح Learn لنسخه.'),
  },
  // G16-A1 (slice 2): the mentor learns their profile was approved.
  learn_mentor_approved: {
    title: t('Your mentor profile was approved', 'Tu perfil de mentor fue aprobado', 'Votre profil de mentor a été approuvé', 'Yo apwouve pwofil mantò ou', 'تمت الموافقة على ملفك كمرشد'),
    body: t('An admin approved your mentor profile. Learners can now find you in the mentor directory.',
      'Un administrador aprobó tu perfil de mentor. Los estudiantes ya pueden encontrarte en el directorio de mentores.',
      'Un administrateur a approuvé votre profil de mentor. Les apprenants peuvent désormais vous trouver dans l’annuaire des mentors.',
      'Yon administratè apwouve pwofil mantò ou. Aprenan yo ka jwenn ou kounye a nan anyè mantò yo.',
      'وافق مسؤول على ملفك كمرشد. يمكن للمتعلمين الآن العثور عليك في دليل المرشدين.'),
  },
  // G16-A1 (slice 2): the mentor learns their profile was rejected.
  learn_mentor_rejected: {
    title: t('Your mentor profile needs changes', 'Tu perfil de mentor necesita cambios', 'Votre profil de mentor doit être modifié', 'Pwofil mantò ou bezwen chanjman', 'يحتاج ملفك كمرشد إلى تعديلات'),
    body: t('An admin reviewed your mentor profile and asked for changes. Open Learn to update it.',
      'Un administrador revisó tu perfil de mentor y pidió cambios. Abre Learn para actualizarlo.',
      'Un administrateur a examiné votre profil de mentor et demandé des modifications. Ouvrez Learn pour le mettre à jour.',
      'Yon administratè revize pwofil mantò ou epi li mande chanjman. Louvri Learn pou mete li ajou.',
      'راجع مسؤول ملفك كمرشد وطلب تعديلات. افتح Learn لتحديثه.'),
  },
  // G16-A8 (slice 5): the assessor learns a reassignment stranded their
  // in-flight assessment. The old match is closed, so the request
  // can no longer be decided; the learner was offered a one-tap
  // re-request against the new match.
  learn_assessment_stranded: {
    title: t('A learner reassigned and left an assessment undecided', 'Un estudiante se reasignó y dejó una evaluación sin decidir', 'Un apprenant a changé de mentor et laissé une évaluation sans décision', 'Yon aprenan chanje mantò epi kite yon evalyasyon san desizyon', 'أعاد متعلم تعيين نفسه وترك تقييمًا دون قرار'),
    body: t('A learner you assess reassigned to another mentor. Their open assessment with you can no longer be decided because the match closed.',
      'Un estudiante al que evalúas se reasignó a otro mentor. Su evaluación abierta contigo ya no se puede decidir porque la asignación se cerró.',
      'Un apprenant que vous évaluez a changé de mentor. Son évaluation ouverte avec vous ne peut plus être tranchée car la mise en relation est close.',
      'Yon aprenan ou ap evalye chanje mantò. Evalyasyon louvri li avè ou a pa ka deside ankò paske koneksyon an fèmen.',
      'أعاد متعلم تقيّمه تعيين نفسه إلى مرشد آخر. لم يعد بالإمكان البت في تقييمه المفتوح معك لأن المطابقة أُغلقت.'),
  },
};

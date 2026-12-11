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
  // G16-A8: the assessor learns a reassignment stranded their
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

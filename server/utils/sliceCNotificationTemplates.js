'use strict';

// Slice C notification templates in the five app languages.
// - item 30 (G18-A7): escalation owner notices (assigned on trigger,
//   step due from the sweeper).
// - item 29 (G18-A6): callback request / contacted notices.
// - item 33 (Q11): queue escalation notice.
// Placeholders use the {name} convention; tNotif(type, lang, params)
// in utils/i18n.js performs the interpolation.

const t = (en, es, fr, ht, ar) => ({ en, es, fr, ht, ar });

exports.sliceCNotifications = {
  support_escalation_assigned: {
    title: t('Support conversation escalated to you', 'Conversación de soporte escalada a ti', 'Conversation de support escalée vers vous', 'Konvèsasyon sipò yo eskale ba ou', 'تم تصعيد محادثة الدعم إليك'),
    body: t('A support conversation was escalated to you. Open the support queue to take ownership.', 'Una conversación de soporte se escaló a ti. Abre la cola de soporte para tomarla.', 'Une conversation de support vous a été escalée. Ouvrez la file de support pour en prendre la charge.', 'Yo eskale yon konvèsasyon sipò ba ou. Louvri ke sipò a pou w pran l an chaj.', 'تم تصعيد محادثة دعم إليك. افتح قائمة الدعم لتتولاها.'),
  },
  support_escalation_step_due: {
    title: t('Escalation step due', 'Paso de escalación vencido', 'Étape d’escalade échue', 'Etap eskalasyon an rive', 'حان موعد خطوة التصعيد'),
    body: t('The next step of a support escalation policy is due. Open the support queue to act on it.', 'El siguiente paso de una política de escalación de soporte venció. Abre la cola de soporte para actuar.', 'La prochaine étape d’une politique d’escalade de support est échue. Ouvrez la file de support pour agir.', 'Pwochen etap yon règ eskalasyon sipò rive. Louvri ke sipò a pou w aji.', 'حان موعد الخطوة التالية من سياسة تصعيد الدعم. افتح قائمة الدعم لاتخاذ إجراء.'),
  },
  support_callback_requested: {
    title: t('New callback request', 'Nueva solicitud de devolución de llamada', 'Nouvelle demande de rappel', 'Nouvo demann pou yo rele tounen', 'طلب معاودة اتصال جديد'),
    body: t('A user asked for a callback. Open the callback queue to see the requested window and channel.', 'Un usuario pidió una devolución de llamada. Abre la cola de devoluciones para ver la ventana y el canal solicitados.', 'Un utilisateur a demandé un rappel. Ouvrez la file des rappels pour voir la fenêtre et le canal demandés.', 'Yon itilizatè mande pou yo rele l tounen. Louvri ke rapèl yo pou wè fenèt la ak kanal yo mande a.', 'طلب مستخدم معاودة اتصال. افتح قائمة المعاودات لعرض النافذة والقناة المطلوبتين.'),
  },
  support_callback_contacted: {
    title: t('We are reaching out about your callback', 'Te contactaremos por tu devolución de llamada', 'Nous vous contactons pour votre rappel', 'N ap kontakte ou pou rapèl ou a', 'نتواصل معك بشأن طلب المعاودة'),
    body: t('A support agent picked up your callback request and will reach out in the window you asked for.', 'Un agente de soporte tomó tu solicitud de devolución de llamada y te contactará en la ventana que pediste.', 'Un agent de support a pris votre demande de rappel et vous contactera dans la fenêtre demandée.', 'Yon ajan sipò pran demann rapèl ou a epi l ap kontakte ou nan fenèt ou te mande a.', 'تولى وكيل دعم طلب المعاودة الخاص بك وسيتواصل معك في النافذة التي طلبتها.'),
  },
  queue_item_escalated: {
    title: t('Queue item escalated', 'Elemento de la cola escalado', 'Élément de file escalé', 'Atik nan ke a eskale', 'تم تصعيد عنصر من القائمة'),
    body: t('A queue item was escalated to the next band. Open queue oversight to review it.', 'Un elemento de la cola se escaló al siguiente nivel. Abre la supervisión de colas para revisarlo.', 'Un élément de file a été escalé au niveau suivant. Ouvrez la supervision des files pour le revoir.', 'Yo eskale yon atik nan ke a nan nivo siperyè a. Louvri sipèvizyon ke yo pou w revize l.', 'تم تصعيد عنصر من القائمة إلى المستوى التالي. افتح الإشراف على القوائم لمراجعته.'),
  },
};

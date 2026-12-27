const { userContactRead: contactRead } = require('../security/userContactRead');
const logger = require('../utils/logger');
const { maskEmail } = require('../utils/directQuote');
const escapeHtml = require('../utils/escapeHtml');
const pool = require('../db');
const emailService = require('./emailService');
const { renderOxSteedEmail, normalizeEmailLanguage } = require('../utils/emailTemplate');
const { formatMoney } = require('../validation/money');

// MK-09 (sector audit 2026-12-15): order emails use the shared
// renderOxSteedEmail layout (logo, dark mode, RTL) with copy in the
// buyer's preferred language and exponent-aware money formatting.
// Amounts are minor units; the currency comes from the order's
// transaction row and defaults to USD only when none exists yet.
const COPY = {
  en: {
    greeting: (name) => `Hi ${name || 'there'},`,
    confirmationSubject: (id) => `Order confirmation #${id}`,
    confirmationTitle: 'Order confirmed',
    confirmationIntro: 'Thank you for your order. We have received it and will process it right away.',
    paymentSubject: (id) => `Payment received for order #${id}`,
    paymentTitle: 'Payment received',
    paymentIntro: (id) => `Your payment for order #${id} has been received.`,
    shippedSubject: (id) => `Your order #${id} has shipped`,
    shippedTitle: 'Your order has shipped',
    shippedIntro: (id) => `Good news. Your order #${id} has shipped.`,
    pickupReadyTitle: 'Your order is ready for pickup',
    pickupReadyIntro: (id) => `Your order #${id} is ready for pickup. Show your pickup code when you arrive.`,
    cancelledSubject: (id) => `Order #${id} cancelled`,
    cancelledTitle: 'Order cancelled',
    cancelledIntro: (id) => `Your order #${id} has been cancelled.`,
    orderNumber: 'Order number',
    orderDate: 'Order date',
    product: 'Product',
    quantity: 'Quantity',
    subtotal: 'Subtotal',
    tax: 'Tax',
    shipping: 'Shipping',
    discount: 'Discount',
    total: 'Total',
    amount: 'Amount',
    status: 'Status',
    paymentConfirmed: 'Payment confirmed',
    trackingNumber: 'Tracking number',
    carrier: 'Carrier',
    reason: 'Reason',
    refundNote: 'If a refund applies, it will be processed to your original payment method.',
    pickupCode: 'Pickup code',
    pickupWindow: 'Pickup window',
    fulfillment: 'Fulfillment',
    pickup: 'Pickup',
    shippingMethod: 'Shipping',
    viewOrder: 'View your order',
    footer: 'You are receiving this message because you placed an order on OxSteed.',
  },
  es: {
    greeting: (name) => `Hola ${name || ''}:`.replace(' :', ':'),
    confirmationSubject: (id) => `Confirmación del pedido #${id}`,
    confirmationTitle: 'Pedido confirmado',
    confirmationIntro: 'Gracias por tu pedido. Lo recibimos y lo procesaremos enseguida.',
    paymentSubject: (id) => `Pago recibido para el pedido #${id}`,
    paymentTitle: 'Pago recibido',
    paymentIntro: (id) => `Recibimos tu pago para el pedido #${id}.`,
    shippedSubject: (id) => `Tu pedido #${id} fue enviado`,
    shippedTitle: 'Tu pedido fue enviado',
    shippedIntro: (id) => `Buenas noticias. Tu pedido #${id} fue enviado.`,
    pickupReadyTitle: 'Tu pedido está listo para recoger',
    pickupReadyIntro: (id) => `Tu pedido #${id} está listo para recoger. Muestra tu código de recogida al llegar.`,
    cancelledSubject: (id) => `Pedido #${id} cancelado`,
    cancelledTitle: 'Pedido cancelado',
    cancelledIntro: (id) => `Tu pedido #${id} fue cancelado.`,
    orderNumber: 'Número de pedido',
    orderDate: 'Fecha del pedido',
    product: 'Producto',
    quantity: 'Cantidad',
    subtotal: 'Subtotal',
    tax: 'Impuestos',
    shipping: 'Envío',
    discount: 'Descuento',
    total: 'Total',
    amount: 'Monto',
    status: 'Estado',
    paymentConfirmed: 'Pago confirmado',
    trackingNumber: 'Número de seguimiento',
    carrier: 'Transportista',
    reason: 'Motivo',
    refundNote: 'Si corresponde un reembolso, se procesará a tu método de pago original.',
    pickupCode: 'Código de recogida',
    pickupWindow: 'Horario de recogida',
    fulfillment: 'Entrega',
    pickup: 'Recogida',
    shippingMethod: 'Envío',
    viewOrder: 'Ver tu pedido',
    footer: 'Recibes este mensaje porque hiciste un pedido en OxSteed.',
  },
  fr: {
    greeting: (name) => `Bonjour ${name || ''},`.replace(' ,', ','),
    confirmationSubject: (id) => `Confirmation de commande #${id}`,
    confirmationTitle: 'Commande confirmée',
    confirmationIntro: 'Merci pour votre commande. Nous l\'avons reçue et nous la traiterons tout de suite.',
    paymentSubject: (id) => `Paiement reçu pour la commande #${id}`,
    paymentTitle: 'Paiement reçu',
    paymentIntro: (id) => `Votre paiement pour la commande #${id} a été reçu.`,
    shippedSubject: (id) => `Votre commande #${id} a été expédiée`,
    shippedTitle: 'Votre commande a été expédiée',
    shippedIntro: (id) => `Bonne nouvelle. Votre commande #${id} a été expédiée.`,
    pickupReadyTitle: 'Votre commande est prête à retirer',
    pickupReadyIntro: (id) => `Votre commande #${id} est prête à retirer. Présentez votre code de retrait à votre arrivée.`,
    cancelledSubject: (id) => `Commande #${id} annulée`,
    cancelledTitle: 'Commande annulée',
    cancelledIntro: (id) => `Votre commande #${id} a été annulée.`,
    orderNumber: 'Numéro de commande',
    orderDate: 'Date de commande',
    product: 'Produit',
    quantity: 'Quantité',
    subtotal: 'Sous-total',
    tax: 'Taxes',
    shipping: 'Livraison',
    discount: 'Remise',
    total: 'Total',
    amount: 'Montant',
    status: 'Statut',
    paymentConfirmed: 'Paiement confirmé',
    trackingNumber: 'Numéro de suivi',
    carrier: 'Transporteur',
    reason: 'Motif',
    refundNote: 'Si un remboursement s\'applique, il sera versé sur votre moyen de paiement d\'origine.',
    pickupCode: 'Code de retrait',
    pickupWindow: 'Créneau de retrait',
    fulfillment: 'Mode de réception',
    pickup: 'Retrait',
    shippingMethod: 'Livraison',
    viewOrder: 'Voir votre commande',
    footer: 'Vous recevez ce message parce que vous avez passé une commande sur OxSteed.',
  },
  ht: {
    greeting: (name) => `Bonjou ${name || ''},`.replace(' ,', ','),
    confirmationSubject: (id) => `Konfimasyon kòmand #${id}`,
    confirmationTitle: 'Kòmand konfime',
    confirmationIntro: 'Mèsi pou kòmand ou a. Nou resevwa li epi n ap trete li touswit.',
    paymentSubject: (id) => `Peman resevwa pou kòmand #${id}`,
    paymentTitle: 'Peman resevwa',
    paymentIntro: (id) => `Nou resevwa peman ou pou kòmand #${id}.`,
    shippedSubject: (id) => `Kòmand #${id} ou a voye`,
    shippedTitle: 'Kòmand ou a voye',
    shippedIntro: (id) => `Bon nouvèl. Kòmand #${id} ou a voye.`,
    pickupReadyTitle: 'Kòmand ou a pare pou w vin pran li',
    pickupReadyIntro: (id) => `Kòmand #${id} ou a pare. Montre kòd retrè ou a lè w rive.`,
    cancelledSubject: (id) => `Kòmand #${id} anile`,
    cancelledTitle: 'Kòmand anile',
    cancelledIntro: (id) => `Kòmand #${id} ou a anile.`,
    orderNumber: 'Nimewo kòmand',
    orderDate: 'Dat kòmand',
    product: 'Pwodwi',
    quantity: 'Kantite',
    subtotal: 'Soustotal',
    tax: 'Taks',
    shipping: 'Livrezon',
    discount: 'Rabè',
    total: 'Total',
    amount: 'Montan',
    status: 'Estati',
    paymentConfirmed: 'Peman konfime',
    trackingNumber: 'Nimewo swivi',
    carrier: 'Transpòtè',
    reason: 'Rezon',
    refundNote: 'Si gen ranbousman, n ap voye li sou mwayen peman orijinal ou a.',
    pickupCode: 'Kòd retrè',
    pickupWindow: 'Lè retrè',
    fulfillment: 'Fason resepsyon',
    pickup: 'Retrè',
    shippingMethod: 'Livrezon',
    viewOrder: 'Wè kòmand ou a',
    footer: 'Ou resevwa mesaj sa a paske w te pase yon kòmand sou OxSteed.',
  },
  ar: {
    greeting: (name) => `مرحبًا ${name || ''}،`.replace(' ،', '،'),
    confirmationSubject: (id) => `تأكيد الطلب #${id}`,
    confirmationTitle: 'تم تأكيد الطلب',
    confirmationIntro: 'شكرًا لطلبك. استلمناه وسنعالجه على الفور.',
    paymentSubject: (id) => `تم استلام الدفع للطلب #${id}`,
    paymentTitle: 'تم استلام الدفع',
    paymentIntro: (id) => `تم استلام دفعتك للطلب #${id}.`,
    shippedSubject: (id) => `تم شحن طلبك #${id}`,
    shippedTitle: 'تم شحن طلبك',
    shippedIntro: (id) => `خبر سار. تم شحن طلبك #${id}.`,
    pickupReadyTitle: 'طلبك جاهز للاستلام',
    pickupReadyIntro: (id) => `طلبك #${id} جاهز للاستلام. أظهر رمز الاستلام عند وصولك.`,
    cancelledSubject: (id) => `تم إلغاء الطلب #${id}`,
    cancelledTitle: 'تم إلغاء الطلب',
    cancelledIntro: (id) => `تم إلغاء طلبك #${id}.`,
    orderNumber: 'رقم الطلب',
    orderDate: 'تاريخ الطلب',
    product: 'المنتج',
    quantity: 'الكمية',
    subtotal: 'المجموع الفرعي',
    tax: 'الضريبة',
    shipping: 'الشحن',
    discount: 'الخصم',
    total: 'المجموع',
    amount: 'المبلغ',
    status: 'الحالة',
    paymentConfirmed: 'تم تأكيد الدفع',
    trackingNumber: 'رقم التتبع',
    carrier: 'شركة الشحن',
    reason: 'السبب',
    refundNote: 'إذا كان هناك استرداد، فسيتم إرجاعه إلى وسيلة الدفع الأصلية.',
    pickupCode: 'رمز الاستلام',
    pickupWindow: 'وقت الاستلام',
    fulfillment: 'طريقة الاستلام',
    pickup: 'استلام',
    shippingMethod: 'شحن',
    viewOrder: 'عرض طلبك',
    footer: 'تتلقى هذه الرسالة لأنك قدمت طلبًا على OxSteed.',
  },
};

function copyFor(order) {
  const language = normalizeEmailLanguage(order?.preferred_language || 'en');
  return { language, copy: COPY[language] || COPY.en };
}

function money(order, minor, language) {
  const currency = String(order?.currency || 'USD').toUpperCase();
  return formatMoney(Number(minor || 0), currency, language === 'ht' ? 'fr-HT' : language);
}

function formatDate(value, language) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'ht' ? 'fr-HT' : language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function fulfillmentDetails(order, copy, language) {
  const details = [];
  if (order.fulfillment_method === 'pickup') {
    details.push({ label: copy.fulfillment, value: copy.pickup });
    if (order.pickup_code) details.push({ label: copy.pickupCode, value: order.pickup_code });
    if (order.pickup_window_start && order.pickup_window_end) {
      details.push({
        label: copy.pickupWindow,
        value: `${formatDate(order.pickup_window_start, language)} - ${formatDate(order.pickup_window_end, language)}`,
      });
    }
  } else if (order.fulfillment_method === 'shipping') {
    details.push({ label: copy.fulfillment, value: copy.shippingMethod });
  }
  return details;
}

async function fetchOrder(orderId, statusFilter = null) {
  const { rows } = await pool.query(
    `SELECT mo.*, ${contactRead.project(['email'], 'u')}, u.first_name, u.preferred_language,
            (SELECT mt.currency FROM marketplace_transactions mt
              WHERE mt.order_id = mo.id
              ORDER BY mt.created_at DESC LIMIT 1) AS currency
       FROM marketplace_orders mo
       JOIN users u ON mo.customer_id = u.id
      WHERE mo.id = $1 ${statusFilter ? 'AND mo.status = $2' : ''}${contactRead.encrypted ? ' AND u.deleted_at IS NULL' : ''}`,
    statusFilter ? [orderId, statusFilter] : [orderId]
  );
  return contactRead.hydrate(rows[0], ['email'], { rowId: rows[0]?.customer_id }) || null;
}

async function sendOrderEmail({ order, subject, rendered, idempotencyKey, logLabel }) {
  const result = await emailService.send({
    to: order.email,
    subject,
    html: rendered.html,
    text: rendered.text,
    idempotencyKey,
  });
  if (!result) {
    logger.error(`${logLabel} email not sent: email is not configured`, { orderId: order.id });
    return false;
  }
  logger.info(`${logLabel} email sent`, { orderId: order.id, email: maskEmail(order.email) });
  return true;
}

function buildOrderConfirmationEmail(order, items) {
  const { language, copy } = copyFor(order);
  const itemsHtml = (items || []).map((item) => (
    `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;">`
    + `<strong>${escapeHtml(item.name)}</strong><br>`
    + `${escapeHtml(copy.quantity)}: ${escapeHtml(String(item.quantity))}</td>`
    + `<td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:end;">`
    + `${escapeHtml(money(order, item.total_price_cents, language))}</td></tr>`
  )).join('');
  const bodyHtml = itemsHtml
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0;">${itemsHtml}</table>`
    : '';
  const bodyText = (items || [])
    .map((item) => `${item.name} x ${item.quantity}: ${money(order, item.total_price_cents, language)}`)
    .join('\n');
  return renderOxSteedEmail({
    language,
    title: copy.confirmationTitle,
    intro: `${copy.greeting(order.first_name)}\n${copy.confirmationIntro}`,
    bodyHtml,
    bodyText,
    details: [
      { label: copy.orderNumber, value: `#${order.id}` },
      { label: copy.orderDate, value: formatDate(order.created_at, language) },
      ...fulfillmentDetails(order, copy, language),
      { label: copy.subtotal, value: money(order, order.subtotal_cents, language) },
      { label: copy.tax, value: money(order, order.tax_cents, language) },
      { label: copy.shipping, value: money(order, order.shipping_cents, language) },
      ...(Number(order.discount_cents) > 0
        ? [{ label: copy.discount, value: `-${money(order, order.discount_cents, language)}` }]
        : []),
      { label: copy.total, value: money(order, order.total_cents, language) },
    ],
    cta: { label: copy.viewOrder, url: `/marketplace/orders/${order.id}` },
    footerText: copy.footer,
  });
}

function buildPaymentReceivedEmail(order) {
  const { language, copy } = copyFor(order);
  return renderOxSteedEmail({
    language,
    title: copy.paymentTitle,
    intro: `${copy.greeting(order.first_name)}\n${copy.paymentIntro(order.id)}`,
    details: [
      { label: copy.orderNumber, value: `#${order.id}` },
      { label: copy.amount, value: money(order, order.total_cents, language) },
      { label: copy.orderDate, value: formatDate(order.created_at, language) },
      { label: copy.status, value: copy.paymentConfirmed },
      ...fulfillmentDetails(order, copy, language),
    ],
    cta: { label: copy.viewOrder, url: `/marketplace/orders/${order.id}` },
    footerText: copy.footer,
  });
}

function buildOrderShippedEmail(order, trackingNumber = null, carrier = null) {
  const { language, copy } = copyFor(order);
  const isPickup = order.fulfillment_method === 'pickup';
  return renderOxSteedEmail({
    language,
    title: isPickup ? copy.pickupReadyTitle : copy.shippedTitle,
    intro: `${copy.greeting(order.first_name)}\n${isPickup ? copy.pickupReadyIntro(order.id) : copy.shippedIntro(order.id)}`,
    details: [
      { label: copy.orderNumber, value: `#${order.id}` },
      ...fulfillmentDetails(order, copy, language),
      ...(!isPickup && trackingNumber
        ? [{ label: copy.trackingNumber, value: trackingNumber }]
        : []),
      ...(!isPickup && carrier ? [{ label: copy.carrier, value: carrier }] : []),
    ],
    cta: { label: copy.viewOrder, url: `/marketplace/orders/${order.id}` },
    footerText: copy.footer,
  });
}

function buildOrderCancelledEmail(order, reason = null) {
  const { language, copy } = copyFor(order);
  return renderOxSteedEmail({
    language,
    title: copy.cancelledTitle,
    intro: `${copy.greeting(order.first_name)}\n${copy.cancelledIntro(order.id)}\n${copy.refundNote}`,
    details: [
      { label: copy.orderNumber, value: `#${order.id}` },
      ...(reason ? [{ label: copy.reason, value: reason }] : []),
      { label: copy.total, value: money(order, order.total_cents, language) },
    ],
    cta: { label: copy.viewOrder, url: `/marketplace/orders/${order.id}` },
    footerText: copy.footer,
  });
}

async function sendOrderConfirmationEmail(orderId) {
  try {
    const order = await fetchOrder(orderId);
    if (!order) {
      logger.warn('Order not found for confirmation email', { orderId });
      return false;
    }
    const itemsResult = await pool.query(
      `SELECT moi.*, mp.name, mp.product_image_url AS image_url
       FROM marketplace_order_items moi
       JOIN marketplace_products mp ON moi.product_id = mp.id
       WHERE moi.order_id = $1`,
      [orderId]
    );
    const { copy } = copyFor(order);
    return await sendOrderEmail({
      order,
      subject: copy.confirmationSubject(orderId),
      rendered: buildOrderConfirmationEmail(order, itemsResult.rows),
      idempotencyKey: `marketplace-order-confirmation:${orderId}`,
      logLabel: 'Order confirmation',
    });
  } catch (error) {
    logger.error('Error sending order confirmation email', { error, orderId });
    return false;
  }
}

async function sendPaymentReceivedEmail(orderId) {
  try {
    const order = await fetchOrder(orderId, 'paid');
    if (!order) {
      logger.warn('Paid order not found for payment email', { orderId });
      return false;
    }
    const { copy } = copyFor(order);
    return await sendOrderEmail({
      order,
      subject: copy.paymentSubject(orderId),
      rendered: buildPaymentReceivedEmail(order),
      idempotencyKey: `marketplace-order-payment:${orderId}`,
      logLabel: 'Payment received',
    });
  } catch (error) {
    logger.error('Error sending payment received email', { error, orderId });
    return false;
  }
}

async function sendOrderShippedEmail(orderId, trackingNumber = null, carrier = null) {
  try {
    const order = await fetchOrder(orderId);
    if (!order) {
      logger.warn('Order not found for shipped email', { orderId });
      return false;
    }
    const { copy } = copyFor(order);
    return await sendOrderEmail({
      order,
      subject: copy.shippedSubject(orderId),
      rendered: buildOrderShippedEmail(order, trackingNumber, carrier),
      idempotencyKey: `marketplace-order-shipped:${orderId}`,
      logLabel: 'Order shipped',
    });
  } catch (error) {
    logger.error('Error sending order shipped email', { error, orderId });
    return false;
  }
}

async function sendOrderCancelledEmail(orderId, reason = null) {
  try {
    const order = await fetchOrder(orderId, 'cancelled');
    if (!order) {
      logger.warn('Cancelled order not found for email', { orderId });
      return false;
    }
    const { copy } = copyFor(order);
    return await sendOrderEmail({
      order,
      subject: copy.cancelledSubject(orderId),
      rendered: buildOrderCancelledEmail(order, reason),
      idempotencyKey: `marketplace-order-cancelled:${orderId}`,
      logLabel: 'Order cancelled',
    });
  } catch (error) {
    logger.error('Error sending order cancelled email', { error, orderId });
    return false;
  }
}

module.exports = {
  sendOrderConfirmationEmail,
  sendPaymentReceivedEmail,
  sendOrderShippedEmail,
  sendOrderCancelledEmail,
  buildOrderConfirmationEmail,
  buildPaymentReceivedEmail,
  buildOrderShippedEmail,
  buildOrderCancelledEmail,
};

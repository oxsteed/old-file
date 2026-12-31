'use strict';
const {createHash}=require('node:crypto');
const {insertNotification}=require('../security/newMessageNotificationEncryption');
const TYPE='hub_order_update';
// In-app only, no email/push, names, tracking codes, wallet totals or raw IDs.
// These labels are not generated from the request or stored customer input.
const messages={
 en:['Hub order update','Order requested.','Stock reserved. Open Hub orders for the current status.','Order ready for Station pickup.','Order collected.','Order cancelled.','Order refund completed.'],
 fr:['Commande Hub : mise à jour','Commande demandée.','Stock réservé. Ouvrez les commandes Hub pour voir leur état.','Commande prête au retrait en Station.','Commande retirée.','Commande annulée.','Le remboursement de la commande est terminé.'],
 ht:['Mizajou kòmand Hub','Yo mande kòmand lan.','Stock rezève. Louvri kòmand Hub yo pou wè eta yo.','Kòmand lan pare pou ranmase nan Estasyon an.','Yo ranmase kòmand lan.','Kòmand lan anile.','Ranbousman kòmand lan fini.'],
 es:['Actualización del pedido Hub','Pedido solicitado.','Existencias reservadas. Abre los pedidos Hub para ver el estado actual.','Pedido listo para recoger en la Estación.','Pedido recogido.','Pedido cancelado.','Reembolso del pedido completado.'],
 ar:['تحديث طلب هَب','تم طلب الشراء.','تم حجز المخزون. افتح طلبات هَب لمعرفة الحالة الحالية.','الطلب جاهز للاستلام في المحطة.','تم استلام الطلب.','تم إلغاء الطلب.','اكتمل رد مبلغ الطلب.'],
};
const stages={requested:1,allocated:2,at_station:3,collected:4,cancelled:5,refunded:6};
async function queueHubOrderNotice(db,orderId,event){
 if(!Object.hasOwn(stages,event))throw Error('Unsupported Hub notification state');
 // Only exact order buyer and the active seller business owner. Read the
 // current state and notification preferences inside the committing txn.
 // Same master/per-type in-app opt-out rules as notificationService's
 // prefAllows for this new type (no aliases and no dedicated legacy column).
 const {rows}=await db.query(`SELECT DISTINCT u.id,u.preferred_language
 FROM hub_marketplace_orders o JOIN businesses b ON b.id=o.seller_business_id
 JOIN users u ON (u.id=o.buyer_user_id OR (u.id=b.user_id AND b.is_active AND b.deleted_at IS NULL))
 LEFT JOIN notification_preferences np ON np.user_id=u.id
 WHERE o.id=$1 AND o.state=$2 AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
 AND np.in_app_notifications IS DISTINCT FROM false
 AND NOT EXISTS(SELECT 1 FROM notification_type_opt_outs n WHERE n.user_id=u.id AND n.notification_type=$3 AND n.channel='in_app')`,[orderId,event,TYPE]);
 for(const row of rows){
  const copy=messages[String(row.preferred_language||'en').toLowerCase().split(/[-_]/)[0]]||messages.en;
  const key='hub-order:'+createHash('sha256').update(JSON.stringify([orderId,event,row.id])).digest('hex');
  // Use canonical notification insert boundary, existing delivery_key unique
  // dedupe, normal retention/erasure/notification centre. No external
  // delivery inside the transaction or best-effort post-commit gap.
  await insertNotification(db,[row.id,TYPE,copy[0],copy[stages[event]],JSON.stringify({event}),'/products?hubOrders=1',key,false]);
 }
}
module.exports={queueHubOrderNotice};

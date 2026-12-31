'use strict';
const {createHash}=require('node:crypto');
const {insertNotification}=require('../security/newMessageNotificationEncryption');
const TYPE='hub_rental_deposit_update';
const messages={
 en:['Hub rental deposit','A deposit deduction was claimed. Review your rental deposit and dispute if needed.','A deposit claim was independently reviewed. Check your deposit for the decision.','Your refundable deposit was released.','A reviewed deposit deduction was completed. The remainder was released.','Your deposit claim dispute was submitted.'],
 fr:['Dépôt de location Hub','Une retenue sur dépôt a été demandée. Consultez votre dépôt et contestez-la si nécessaire.','Une demande de retenue a été examinée de façon indépendante. Consultez la décision.','Votre dépôt remboursable a été libéré.','Une retenue examinée a été effectuée. Le solde a été libéré.','Votre contestation de retenue a été enregistrée.'],
 ht:['Depo lwaye Hub','Yo mande yon dediksyon sou depo a. Verifye depo w epi konteste l si sa nesesè.','Yo revize demann dediksyon an ak endepandans. Gade desizyon an nan depo w la.','Depo ranbousab ou a libere.','Yo fè dediksyon ki te revize a. Rès la libere.','Yo resevwa kontestasyon ou sou depo a.'],
 es:['Depósito de alquiler Hub','Se solicitó una deducción del depósito. Revisa el depósito e impugna si es necesario.','Una deducción del depósito fue revisada de forma independiente. Consulta la decisión.','Se liberó tu depósito reembolsable.','Se aplicó una deducción revisada. Se liberó el resto.','Se registró tu impugnación del depósito.'],
 ar:['تأمين إيجار هَب','طُلب خصم من التأمين. راجع تأمين الإيجار واعترض إذا لزم الأمر.','تمت مراجعة طلب الخصم بصورة مستقلة. راجع القرار.','تم تحرير التأمين القابل للاسترداد.','تم خصم المبلغ المعتمد وتحرير الباقي.','تم تقديم اعتراضك على خصم التأمين.'],
};
const states={claimed:1,approved:2,refunded:3,settled:4,disputed:5};
const key=(event,reservationId,userId)=>'hub-deposit:'+createHash('sha256').update(event+':'+reservationId+':'+userId).digest('hex');
async function queueDepositNotice(db,reservationId,event){
 if(!Object.hasOwn(states,event))throw Error('Unsupported deposit event');
 const {rows}=await db.query(`SELECT DISTINCT u.id,u.preferred_language FROM hub_rental_deposits d JOIN businesses b ON b.id=d.operator_business_id
 JOIN users u ON u.id=d.payer_user_id OR (u.id=b.user_id AND b.is_active AND b.deleted_at IS NULL)
 LEFT JOIN notification_preferences p ON p.user_id=u.id
 WHERE d.reservation_id=$1 AND d.state=$2 AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
 AND p.in_app_notifications IS DISTINCT FROM false
 AND NOT EXISTS(SELECT 1 FROM notification_type_opt_outs n WHERE n.user_id=u.id AND n.notification_type=$3 AND n.channel='in_app')`,[reservationId,event,TYPE]);
 for(const row of rows){const copy=messages[String(row.preferred_language||'en').toLowerCase().split(/[-_]/)[0]]||messages.en;
 await insertNotification(db,[row.id,TYPE,copy[0],copy[states[event]],JSON.stringify({event}),'/logistics/warehousing?hubObligations=1',key(event,reservationId,row.id),false]);}
}
async function noticeReadStatus(db,r){
 if(!r.claimed_at)return {readAt:null,eligible:false};
 const {rows}=await db.query(`SELECT read_at,read_at<=clock_timestamp()-interval '48 hours' AS eligible FROM notifications WHERE user_id=$1 AND type=$2 AND delivery_key=$3
 AND data->>'event'='claimed' AND is_read AND read_at>=$4::timestamptz`,[r.actor_id,TYPE,key('claimed',r.id,r.actor_id),r.claimed_at]);
 return {readAt:rows[0]?.read_at||null,eligible:rows[0]?.eligible===true};
}
async function noticeOpportunity(db,r){return !!r.disputed_at||(await noticeReadStatus(db,r)).eligible;}
module.exports={queueDepositNotice,noticeOpportunity,noticeReadStatus};

'use strict';

// No transport or worker. A preview is never a delivery acknowledgment.
const catalog={
  created:['Parcel registered','Paquete registrado','Colis enregistré','Pakè anrejistre','تم تسجيل الطرد'],
  weight:['Weight review','Revisión del peso','Vérification du poids','Verifikasyon pwa','مراجعة الوزن'],
  transit:['In transit','En tránsito','En transit','Sou wout','قيد النقل'],
  station:['Station arrival recorded','Llegada a la estación registrada','Arrivée à la station enregistrée','Arive nan estasyon an anrejistre','تم تسجيل الوصول إلى المحطة'],
  delivery:['Out for delivery','En reparto','En cours de livraison','An livrezon','خرج للتوصيل'],
  review:['Please contact support','Contacta con soporte','Contactez le service client','Kontakte sèvis kliyan','يرجى التواصل مع الدعم'],
  delivered:['Delivery recorded','Entrega registrada','Livraison enregistrée','Livrezon anrejistre','تم تسجيل التسليم']
};
const types={created:'created',reweighed:'weight',sender_consent:'weight',dispatched:'transit',
  arrived_dest:'station',out_for_delivery:'delivery',exception:'review',returned:'review',delivered:'delivered'};
const languages=['en','es','fr','ht','ar'];
const parties=['sender','recipient'];

function masked(result){
  const {status,tracking_code:code}=result.shipment;
  if(!['created','dropped_off','in_transit','at_dest_station','out_for_delivery','exception',
    'delivered','returned','cancelled'].includes(status) || !/^[A-Z0-9-]{8,24}$/.test(code))
    throw Error('Tracking unavailable');
  return {status,reference:'••••'+code.slice(-4)};
}

async function notice(db,who,c,check){
  const {shipmentId:ship,eventId:event,party}=c;
  if(c.action==='assist'){
    check(who.principal==='fx_assist');
    return (await db.query(`SELECT a.party,a.reason,s.case_id AS "caseId"
      FROM movement_proof.assistance a LEFT JOIN fixture_support s USING(shipment_id,event_id)
      WHERE a.shipment_id=$1 AND a.event_id=$2 ORDER BY a.party`,[ship,event])).rows;
  }
  check(who.principal==='fx_notice');
  const {rows:[source]}=await db.query(`SELECT s.sender_user_id,s.recipient_user_id,e.event_type
    FROM logistics_shipments s JOIN logistics_custody_events e ON e.shipment_id=s.id
    WHERE s.id=$1 AND e.id=$2 AND e.created_at<=clock_timestamp()`,[ship,event]);
  check(source && Object.hasOwn(types,source.event_type),'source');
  const template=types[source.event_type];
  const previews=[];
  for(const target of c.action==='project'?parties:[party]){
    check(parties.includes(target),'input');
    const args=[ship,event,target];
    const {rows:[pref]}=await db.query(`SELECT locale,channel,revision FROM fixture_opt_in
      WHERE shipment_id=$1 AND party=$2 AND person=$3 AND allowed AND verified AND policy_allows
        AND revision IS NOT NULL AND channel IN ('in_app','email','sms')`,
      [ship,target,source[target+'_user_id']]);
    const eligible=pref && languages.includes(pref.locale);
    if(c.action==='project'){
      await db.query('RESET ROLE');
      await db.query('SELECT fixture_project_notice($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [who.person,who.device,...args,template,...(eligible?[pref.locale,pref.channel,pref.revision]:[null,null,null])]);
      await db.query('SET LOCAL ROLE fx_notice');
    }
    const {rows:[row]}=await db.query(`SELECT * FROM movement_proof.notices
      WHERE shipment_id=$1 AND event_id=$2 AND party=$3`,args);
    check(row && row.template===template,'source');
    const reason=!row.channel?'no_channel':
      !eligible || row.revision!==pref.revision || row.locale!==pref.locale || row.channel!==pref.channel
        ?'withdrawn':c.action==='failed'?'failed':null;
    if(reason){
      await db.query('RESET ROLE');
      await db.query('SELECT fixture_assist_notice($1,$2,$3,$4,$5,$6)',[who.person,who.device,...args,reason]);
      await db.query('SET LOCAL ROLE fx_notice');
    }
    const assisted=await db.query(`SELECT 1 FROM movement_proof.assistance
      WHERE shipment_id=$1 AND event_id=$2 AND party=$3`,args);
    if(assisted.rowCount) previews.push({party:target,state:'assisted'});
    else previews.push({party:target,state:'queued',channel:row.channel,locale:row.locale,
      text:catalog[template][languages.indexOf(row.locale)]});
  }
  return previews;
}
module.exports={masked,notice};

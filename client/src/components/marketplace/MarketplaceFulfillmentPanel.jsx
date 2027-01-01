import {useSearchParams} from 'react-router-dom';
import React,{useState,useRef,useCallback} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import {createStableIdempotencyKeyStore} from '../../lib/idempotency';
import {fulfillmentCopy} from './fulfillmentCopy';
import ManualRefundEvidence from './ManualRefundEvidence';

function SuborderActions({child,orderId,method,businessId,admin=false,canManage=false,onChanged}){
 const {t,i18n}=useTranslation(),c=fulfillmentCopy(i18n.language);
 const [quantities,setQuantities]=useState({}),[tracking,setTracking]=useState(''),[carrier,setCarrier]=useState(''),[codes,setCodes]=useState({}),[reconcile,setReconcile]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const keys=useRef(createStableIdempotencyKeyStore()),lock=useRef(false);
 const base=admin?`/admin/orders/${orderId}`:`/businesses/${businessId}/marketplace-orders/${orderId}`;
 const childPath=`${base}/suborders/${child.id}`;
 const run=async operation=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await operation();await onChanged?.();}catch{setError(c.loadError);}finally{setBusy(false);lock.current=false;}};
 const accepted=canManage&&(child.fulfillment_state==='accepted'||child.fulfillment_state==='shipping'||(admin&&child.fulfillment_state==='awaiting_acceptance')||(admin&&child.fulfillment_state==='legacy_unverified'&&reconcile));
 const lines=child.items.map(item=>({itemId:String(item.id),quantity:Number(quantities[item.id]||0)})).filter(item=>item.quantity>0);
 const canShip=canManage&&accepted&&['paid','processing'].includes(child.status)&&lines.length>0&&lines.every(line=>Number.isSafeInteger(line.quantity)&&line.quantity<=child.items.find(item=>String(item.id)===line.itemId).quantity-child.items.find(item=>String(item.id)===line.itemId).shipped_quantity);
 const submit=e=>{e.preventDefault();if(!canShip)return;const payload={lines,trackingNumber:tracking,carrier,suborderId:child.id,reconcileLegacy:reconcile};const key=keys.current.get('marketplace-parcel',payload);run(async()=>{await api.post(admin?`${base}/mark-shipped`:`${childPath}/shipments`,{...payload,clientRequestId:key});keys.current.clear('marketplace-parcel',payload);setQuantities({});setTracking('');setCarrier('');setReconcile(false);});};
 return <article className="space-y-3 border border-border rounded-lg p-3">
  <h3>{c.sellerOrder} #{child.id}{child.seller_name&&<> · {child.seller_name}</>} · {c[child.fulfillment_state]||child.fulfillment_state}</h3>
  {error&&<p role="alert">{error}</p>}
  {child.items.map(item=><p key={item.id}>{item.product_name}{item.variant_label_snapshot&&<> · {item.variant_label_snapshot}</>}{item.variant_sku_snapshot&&<> · <bdi>{item.variant_sku_snapshot}</bdi></>} · {c.remain}: {Math.max(0,item.quantity-item.shipped_quantity)} · {c.received}: {item.received_quantity}/{item.quantity}</p>)}
  {canManage&&!admin&&child.fulfillment_state==='awaiting_acceptance'&&['paid','processing'].includes(child.status)&&<button type="button" disabled={busy} onClick={()=>run(()=>api.post(`${childPath}/accept`,{}))} data-track-private>{c.accept}</button>}
  {admin&&child.fulfillment_state==='legacy_unverified'&&['paid','processing'].includes(child.status)&&<label><input type="checkbox" checked={reconcile} onChange={e=>setReconcile(e.target.checked)} data-track-private data-track="ui.511b226e2f.9"/> {c.reconciliation}</label>}
  {canManage&&accepted&&['paid','processing'].includes(child.status)&&child.items.some(item=>item.shipped_quantity<item.quantity)&&<form onSubmit={submit} className="space-y-2" data-track-private>
    {child.items.filter(item=>item.shipped_quantity<item.quantity).map(item=><label key={item.id} className="block">{item.product_name}{item.variant_label_snapshot&&<> · {item.variant_label_snapshot}</>}{item.variant_sku_snapshot&&<> · <bdi>{item.variant_sku_snapshot}</bdi></>} — {c.qtyToShip}<input className="block border border-border rounded p-2 w-full" type="number" min="0" max={item.quantity-item.shipped_quantity} step="1" value={quantities[item.id]||''} onChange={e=>setQuantities({...quantities,[item.id]:e.target.value})}/></label>)}
    {method!=='pickup'&&<><label className="block">{c.carrier}<input className="block border border-border rounded p-2 w-full" value={carrier} maxLength={120} onChange={e=>setCarrier(e.target.value)}/></label><label className="block">{t('lifePages.order.trackingNumber')}<input className="block border border-border rounded p-2 w-full" value={tracking} maxLength={255} onChange={e=>setTracking(e.target.value)}/></label></>}
    <button type="submit" disabled={busy||!canShip} data-track-private>{c.createParcel}</button>
  </form>}
  {child.shipments.map(parcel=><div key={parcel.id} className="space-y-1 border-t border-border pt-2"><strong>{c.parcel} · {parcel.received_at?c.received:parcel.method==='pickup'?t('lifePages.order.pickupTitle'):c.shipping}</strong>
    {parcel.pickup_location&&<address className="not-italic">{Object.values(parcel.pickup_location).filter(Boolean).join(', ')}</address>}{parcel.tracking_number&&<p>{parcel.carrier} · <bdi>{parcel.tracking_number}</bdi></p>}
    {canManage&&!admin&&parcel.method==='pickup'&&!parcel.received_at&&['paid','processing'].includes(child.status)&&<form onSubmit={e=>{e.preventDefault();const code=codes[parcel.id];run(async()=>{await api.post(`${base}/shipments/${parcel.id}/pickup`,{code});setCodes(old=>({...old,[parcel.id]:''}));});}} data-track-private><label>{c.pickupCodeHint}<input aria-label={c.pickupCodeHint} type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} required value={codes[parcel.id]||''} onChange={e=>setCodes({...codes,[parcel.id]:e.target.value})}/></label><button disabled={busy||!/^\d{6}$/.test(codes[parcel.id]||'')} data-track-private>{c.verifyPickup}</button></form>}
  </div>)}
 </article>;
}
export function AdminMarketplaceFulfillment({order,onChanged}){
 const {i18n}=useTranslation(),c=fulfillmentCopy(i18n.language);
 if(!order?.fulfillmentSuborders?.length)return null;
 return <section className="space-y-3"><h2>{c.title}</h2>{order.fulfillmentSuborders.map(child=><SuborderActions key={child.id} child={child} orderId={order.id} method={order.fulfillmentMethod} admin canManage onChanged={onChanged}/>)}</section>;
}
export default function MarketplaceFulfillmentPanel({businessId,scopeKey}){
 const {t,i18n}=useTranslation(),c=fulfillmentCopy(i18n.language),[page,setPage]=useState(0);
 const [search,setSearch]=useSearchParams(),selected=search.get('marketplaceOrder');
 const read=useCallback(async()=>{const response=await api.get(`/businesses/${businessId}/marketplace-orders`,{params:{limit:20,offset:selected?0:page*20,...(selected?{marketplaceOrder:selected}:{})}});if(!Array.isArray(response.data?.data))throw Error('Invalid seller orders');return {orders:response.data.data,canManage:response.data.canManage===true};},[businessId,page,selected]);
 const resource=useWorkspaceResource({scopeKey:`${scopeKey||businessId}:${selected||page}`,enabled:!!businessId,read});
 return <section className="space-y-3"><h2>{c.title}</h2>
  {selected&&<button onClick={()=>{const next=new URLSearchParams(search);next.delete('marketplaceOrder');setSearch(next);setPage(0);}} data-track-private>{t('logistics.hub.clearFilters')}</button>}
  {resource.status==='loading'&&<p role="status">{t('common.loading')}</p>}
  {['error','forbidden'].includes(resource.status)&&<p role="alert">{c.loadError} <button onClick={resource.reload} data-track="ui.511b226e2f.6">{t('common.retry')}</button></p>}
  {resource.status==='ready'&&!resource.data?.orders?.length&&<p>{c.noOrders}</p>}
  {(resource.data?.orders||[]).map(order=><section key={order.order_id}>
    {order.shipping_address&&<p>{c.shippingAddress}: {typeof order.shipping_address==='object'?Object.values(order.shipping_address).filter(value=>typeof value==='string').join(', '):order.shipping_address}</p>}
    {order.payment_method==='manual_direct'&&<ManualRefundEvidence orderId={order.order_id} scopeKey={scopeKey||businessId} onChanged={resource.reload}/>}
    {order.suborders.map(child=><SuborderActions key={child.id} child={child} orderId={order.order_id} method={order.fulfillment_method} businessId={businessId} canManage={resource.data?.canManage===true} onChanged={resource.reload}/>)}
  </section>)}
   <button disabled={Boolean(selected)||page===0||resource.status==='loading'} onClick={()=>setPage(p=>p-1)} data-track="ui.511b226e2f.7">{t('common.previous')}</button>{' '}<button disabled={Boolean(selected)||resource.status!=='ready'||resource.data?.orders?.length!==20} onClick={()=>setPage(p=>p+1)} data-track="ui.511b226e2f.8">{t('common.next')}</button>
 </section>;
}

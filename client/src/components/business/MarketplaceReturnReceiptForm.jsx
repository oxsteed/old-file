import React,{useState} from 'react';
import {useTranslation} from 'react-i18next';

// Exact receipt intent remains stable until a response is confirmed. A
// network retry cannot silently become a second receipt of the same goods.
export default function MarketplaceReturnReceiptForm({lines=[],onSubmit,disabled=false}){
 const {t}=useTranslation();
 const [draft,setDraft]=useState({});
 const [pending,setPending]=useState(null);
 const [note,setNote]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const editable=lines.filter(l=>Number(l.quantity)>Number(l.received_quantity||0));
 const selected=editable.map(l=>{const d=draft[l.order_item_id]||{};
   return {orderItemId:l.order_item_id,quantity:Number(d.quantity||0),disposition:d.disposition,
     ...(l.business_variant_id&&d.disposition==='restock'?{variantId:l.business_variant_id}:{})};
 }).filter(l=>l.quantity>0);
 const valid=selected.length>0&&selected.every(l=>Number.isInteger(l.quantity)&&['restock','repair','discard'].includes(l.disposition)
   &&l.quantity<=Number(editable.find(x=>String(x.order_item_id)===String(l.orderItemId))?.quantity||0)-Number(editable.find(x=>String(x.order_item_id)===String(l.orderItemId))?.received_quantity||0));
 const edit=(id,fields)=>setDraft(p=>({...p,[id]:{...p[id],...fields}}));
 const send=async()=>{
   if(busy||disabled||(!pending&&!valid))return;
   const payload=pending||{receiptId:crypto.randomUUID(),lines:selected,note:note.trim()||undefined};
   setPending(payload);setBusy(true);setError(false);
   try{await onSubmit(payload);setDraft({});setNote('');setPending(null);}
   catch(e){setError(true);if(e?.response?.status===400||e?.response?.status===409)setPending(null);}
   finally{setBusy(false);}
 };
 return <div className="space-y-2" data-track-private>
   <p className="text-sm">{t('marketplaceReturn.inspectGoods')}</p>
   {editable.map(l=>{
    const remaining=Number(l.quantity)-Number(l.received_quantity||0),d=draft[l.order_item_id]||{};
    return <div className="grid gap-2 sm:grid-cols-3 items-center" key={l.order_item_id}>
      <span>{l.product_name||l.order_item_id} · {t('marketplaceReturn.remainingUnits',{count:remaining})}</span>
      <input type="number" min="0" max={remaining} step="1" value={d.quantity||''} aria-label={t('marketplaceReturn.receivedQuantity')} disabled={busy||disabled||Boolean(pending)} onChange={e=>edit(l.order_item_id,{quantity:e.target.value})} />
      <select aria-label={t('marketplaceReturn.disposition')} value={d.disposition||''} disabled={busy||disabled||Boolean(pending)} onChange={e=>edit(l.order_item_id,{disposition:e.target.value})}>
        <option value="">{t('marketplaceReturn.disposition')}</option>
        {['restock','repair','discard'].map(v=><option key={v} value={v}>{t('marketplaceReturn.'+v)}</option>)}
      </select>
    </div>;
   })}
   <textarea aria-label={t('marketplaceReturn.decisionNote')} maxLength={1000} value={note} disabled={busy||disabled||Boolean(pending)} onChange={e=>setNote(e.target.value)}/>
   {error&&<p role="alert">{pending?t('marketplaceReturn.retryReceipt'):t('marketplaceReturn.receiptRejected')}</p>}
   <button type="button" disabled={busy||disabled||(!pending&&!valid)} onClick={send} className="px-3 py-2 rounded-lg bg-solid-orange text-on-solid">
     {pending?t('marketplaceReturn.retryReceipt'):t('marketplaceReturn.confirmReceipt')}
   </button>
 </div>;
}

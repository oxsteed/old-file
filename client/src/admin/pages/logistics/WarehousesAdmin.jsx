import React,{useCallback,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {adminListWarehouses,adminCreateWarehouse,adminListReceipts,adminReceiveInventory,adminReconcileReceipt} from '../../../api/logistics';
import toast from 'react-hot-toast';
import ConfirmDialog from '../../lib/ConfirmDialog';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import {ROOT,ScopedAdmin,Header,ReadState,Table,Status,ScopeCount,PageControls,Notice,operationsWrite,useRows,useWarehouseCapability,useWrite,number,intQty,PAGE} from './FulfillmentAdminShared';
const defaultWarehouse=()=>({code:'',name:'',country:'',city:'',address:'',contact_name:'',contact_email:'',total_sqft:'',notes:''});
const defaultReceipt=()=>({received_qty:'',shortage_qty:'',damaged_qty:'',notes:''});
export default function WarehousesAdmin(){return <ScopedAdmin component={Warehouses}/>;}
function Warehouses({scope,user}){
 const {t,i18n}=useTranslation();const tx=k=>t('adminWarehouses.'+k);
 const [tab,setTab]=useState('warehouses'),[page,setPage]=useState(0),[showForm,setShowForm]=useState(false),[form,setForm]=useState(defaultWarehouse),[receiptModal,setReceiptModal]=useState(null),[receiveForm,setReceiveForm]=useState(defaultReceipt),[reconcileTarget,setReconcileTarget]=useState(null),[success,setSuccess]=useState('');
 const warehousesLoader=useCallback(()=>adminListWarehouses(),[]);
 const receiptsLoader=useCallback(()=>adminListReceipts({limit:PAGE,offset:page*PAGE}),[page]);
 const warehouses=useRows(scope,warehousesLoader),receipts=useRows(JSON.stringify([scope,page]),receiptsLoader);
 const caps=useWarehouseCapability(scope),write=useWrite();
 const canCreate=operationsWrite(user);
 const canReceive=caps.status==='ready'&&caps.data===true;
 const currentReceipt=id=>receipts.status==='ready'?receipts.data.rows.find(r=>String(r.id)===String(id)):null;
 const createValid=Boolean(form.code.trim()&&form.name.trim()&&/^[a-z]{2}$/i.test(form.country.trim())&&(!form.total_sqft||(/^\d+(\.\d{1,2})?$/.test(form.total_sqft)&&Number(form.total_sqft)<=99999999.99)));
 const receiptValid=Boolean(intQty(receiveForm.received_qty)&&(receiveForm.shortage_qty===''||intQty(receiveForm.shortage_qty))&&(receiveForm.damaged_qty===''||intQty(receiveForm.damaged_qty)));
 const field=(key,label,type='text',options={})=><div className="lx-admin-field" key={key}><label htmlFor={'wh-'+key}>{label}</label><input id={'wh-'+key} type={type} value={form[key]} disabled={write.busy} onChange={e=>setForm(f=>({...f,[key]:e.target.value}))} {...options}/></div>;
 const createWarehouse=async e=>{
   e.preventDefault();if(!canCreate||!createValid||warehouses.status!=='ready'||write.busy)return;
   setSuccess('');
   const payload={...form,code:form.code.trim(),name:form.name.trim(),country:form.country.trim().toUpperCase()};
   if(form.total_sqft==='')delete payload.total_sqft;else payload.total_sqft=Number(form.total_sqft);
   try{
     const done=await write.run(async()=>{const r=await adminCreateWarehouse(payload);if(!r?.data?.id)throw Error('Missing warehouse record');});if(!done)return;
     setSuccess('warehouseCreated');toast.success(tx('warehouseCreated'));setShowForm(false);setForm(defaultWarehouse());warehouses.refresh();
   }catch{warehouses.refresh();}
 };
 const receive=async e=>{
   e.preventDefault();const current=currentReceipt(receiptModal?.id);
   if(!canReceive||!current||current.status!=='expected'||!receiptValid||write.busy)return;
   const payload={received_qty:Number(receiveForm.received_qty),shortage_qty:receiveForm.shortage_qty===''?0:Number(receiveForm.shortage_qty),damaged_qty:receiveForm.damaged_qty===''?0:Number(receiveForm.damaged_qty),notes:receiveForm.notes};
   setSuccess('');
   try{
     const done=await write.run(async()=>{const r=await adminReceiveInventory(current.id,payload);if(String(r?.data?.id)!==String(current.id)||!['receiving','discrepancy'].includes(r.data.status))throw Error('Unexpected receipt scope');});if(!done)return;
     setSuccess('inventoryReceived');toast.success(tx('inventoryReceived'));setReceiptModal(null);receipts.refresh();warehouses.refresh();
   }catch{receipts.refresh();}
 };
 const reconcile=async notes=>{
   const current=currentReceipt(reconcileTarget?.id);
   if(!canReceive||!current||!['receiving','discrepancy'].includes(current.status))throw Error(t('logisticsAdminFulfillment.actionUnavailable'));
   setSuccess('');
   try{const done=await write.run(async()=>{const r=await adminReconcileReceipt(current.id,{notes});if(String(r?.data?.id)!==String(current.id)||r.data.status!=='reconciled')throw Error('Unexpected receipt scope');});if(!done)throw Error(t('logisticsAdminFulfillment.actionUnavailable'));setSuccess('receiptReconciled');toast.success(tx('receiptReconciled'));setReconcileTarget(null);receipts.refresh();warehouses.refresh();}
   catch(err){receipts.refresh();throw err;}
 };
 const closeModal=()=>{if(!write.busy){setReceiptModal(null);write.setError(false);}};
 const changeTab=key=>{setTab(key);setSuccess('');setShowForm(false);closeModal();setReconcileTarget(null);};
 return <div className={ROOT}>
  <Header title={tx('title')} subtitle={tx('subtitle')} actions={tab==='warehouses'&&canCreate&&<button type="button" className="lx-btn-primary" disabled={warehouses.status!=='ready'||write.busy} onClick={()=>{setShowForm(v=>!v);write.setError(false);}}>{tx('addWarehouse')}</button>}/>
  <div className="lx-admin-tabs" role="group" aria-label={tx('title')}>{['warehouses','receipts'].map(k=><button className="lx-btn-secondary" key={k} type="button" aria-pressed={tab===k} disabled={write.busy} onClick={()=>changeTab(k)}>{tx('tabs.'+k)}</button>)}</div>
  {success&&<Notice kind="success">{tx(success)}</Notice>}
  {tab==='warehouses'?<>
   {showForm&&<section className="lx-card lx-admin-section"><h2>{tx('newWarehouse')}</h2>
    {write.error&&<Notice>{t('logisticsAdminFulfillment.actionFailed')}</Notice>}
    <form className="lx-admin-form" onSubmit={createWarehouse}>
     <div className="lx-admin-form-grid">
      {field('code',t('logisticsAdminFulfillment.warehouseCode'),'text',{required:true,maxLength:40})}
      {field('name',tx('form.name'),'text',{required:true,maxLength:200})}
      {field('country',tx('form.country'),'text',{required:true,maxLength:2,pattern:'[A-Za-z]{2}',autoCapitalize:'characters'})}
      {field('city',tx('form.city'),'text',{maxLength:100})}
      {field('address',tx('form.address'))}{field('contact_name',tx('form.contactName'),'text',{maxLength:120})}{field('contact_email',tx('form.contactEmail'),'email',{maxLength:200})}
      {field('total_sqft',t('logisticsAdminFulfillment.areaSqft'),'number',{min:0,max:99999999.99,step:.01,inputMode:'decimal'})}
     </div>
     <div className="lx-admin-field"><label htmlFor="wh-notes">{tx('form.notes')}</label><textarea id="wh-notes" rows={2} value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} disabled={write.busy}/></div>
     <div className="lx-admin-actions"><button className="lx-btn-primary" type="submit" disabled={!createValid||write.busy||warehouses.status!=='ready'}>{write.busy?t('common.saving'):tx('createWarehouse')}</button><button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={()=>setShowForm(false)}>{t('common.cancel')}</button></div>
    </form>
   </section>}
   <ReadState read={warehouses} empty={tx('noWarehousesYet')}><div className="lx-admin-cards">
    {(warehouses.data?.rows||[]).map(w=><article className="lx-card lx-admin-section" key={w.id}><div className="lx-admin-section-head"><div><p className="lx-admin-kicker">{w.code}</p><h2>{w.name}</h2><p className="lx-t-muted">{[w.city,w.country].filter(Boolean).join(', ')}</p></div>{typeof w.is_active==='boolean'&&<Status value={w.is_active?'active':'inactive'}/>}</div>
      <dl className="lx-admin-dl">{[[tx('card.contact'),w.contact_name],[tx('card.email'),w.contact_email],[t('logisticsAdminFulfillment.areaSqft'),w.total_sqft==null?null:number(w.total_sqft,i18n.language)]].map(([k,v])=><div key={k}><dt>{k}</dt><dd dir="auto">{v??'—'}</dd></div>)}</dl>
    </article>)}
   </div></ReadState>
  </>:<section className="lx-card lx-admin-section">
   <div className="lx-admin-section-head"><h2>{tx('tabs.receipts')}</h2><ScopeCount read={receipts}/></div>
   <ReadState read={caps}>{!canReceive&&<Notice kind="info">{t('logisticsAdminFulfillment.readOnly')}</Notice>}</ReadState>
   <ReadState read={receipts} empty={tx('noReceipts')}><Table label={tx('tabs.receipts')} headers={['reference','warehouse','expectedQty','receivedQty','shortage','damaged','status','actions'].map(k=>tx('receiptsTable.'+k))}>
    {(receipts.data?.rows||[]).map(r=><tr key={r.id}><td><strong>{r.reference}</strong></td><td>{r.warehouse_name||r.warehouse_id||'—'}</td><td>{number(r.expected_qty,i18n.language)}</td><td>{number(r.received_qty,i18n.language)}</td><td>{number(r.shortage_qty,i18n.language)}</td><td>{number(r.damaged_qty,i18n.language)}</td><td><Status value={r.status}/></td><td><div className="lx-admin-actions">
     {canReceive&&r.status==='expected'&&<button type="button" className="lx-btn-primary" onClick={()=>{setReceiptModal(r);setReceiveForm(defaultReceipt());write.setError(false);}}>{tx('receive')}</button>}
     {canReceive&&['receiving','discrepancy'].includes(r.status)&&<button type="button" className="lx-btn-secondary" onClick={()=>setReconcileTarget(r)}>{tx('reconcile')}</button>}
    </div></td></tr>)}
   </Table></ReadState>
   {receipts.status==='ready'&&<PageControls page={page} total={receipts.data.total} setPage={p=>{closeModal();setReconcileTarget(null);setPage(p);}}/>}
  </section>}
  <LogisticsModal open={!!receiptModal} title={receiptModal&&t('adminWarehouses.receiveModal.title',{reference:receiptModal.reference})} onClose={closeModal} dismissable={!write.busy}>
   {receiptModal&&<div className={ROOT+' lx-admin-modal-body'}>
    <p>{t('adminWarehouses.receiveModal.expectedText',{qty:number(currentReceipt(receiptModal.id)?.expected_qty,i18n.language)})}</p>
    {write.error&&<Notice>{t('logisticsAdminFulfillment.actionFailed')}</Notice>}
    {currentReceipt(receiptModal.id)?.status!=='expected'&&<Notice kind="info">{t('logisticsAdminFulfillment.actionUnavailable')}</Notice>}
    <form className="lx-admin-form" onSubmit={receive}>
     {['received_qty','shortage_qty','damaged_qty'].map(k=><div className="lx-admin-field" key={k}><label htmlFor={'receive-'+k}>{tx('receiveModal.fields.'+k)}</label><input id={'receive-'+k} type="number" min="0" max="2147483647" step="1" inputMode="numeric" required={k==='received_qty'} value={receiveForm[k]} disabled={write.busy} onChange={e=>setReceiveForm(f=>({...f,[k]:e.target.value}))}/></div>)}
     <div className="lx-admin-field"><label htmlFor="receive-notes">{tx('receiveModal.notes')}</label><textarea id="receive-notes" value={receiveForm.notes} rows={2} disabled={write.busy} onChange={e=>setReceiveForm(f=>({...f,notes:e.target.value}))}/></div>
     <button type="submit" className="lx-btn-primary" disabled={!canReceive||!receiptValid||currentReceipt(receiptModal.id)?.status!=='expected'||write.busy}>{write.busy?t('common.saving'):tx('receiveModal.confirmReceipt')}</button>
     <button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={closeModal}>{t('common.cancel')}</button>
    </form>
   </div>}
  </LogisticsModal>
  <ConfirmDialog open={reconcileTarget!=null} title={tx('reconcileDialog.title')} message={<>{tx('reconcileDialog.message')} <strong>{reconcileTarget?.reference}</strong></>} requireReason reasonLabel={tx('reconcileDialog.reasonLabel')} reasonPlaceholder={tx('reconcileDialog.reasonPlaceholder')} confirmLabel={tx('reconcile')} confirmDisabled={!canReceive||!['receiving','discrepancy'].includes(currentReceipt(reconcileTarget?.id)?.status)} onConfirm={reconcile} onClose={()=>setReconcileTarget(null)}/>
 </div>;
}

import React,{useCallback,useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import {Eye,Plus,Trash2,X} from 'lucide-react';
import MarketplaceFulfillmentPanel from '../marketplace/MarketplaceFulfillmentPanel';
import RetailSettlementReviewPanel from './RetailSettlementReviewPanel';
import MarketplaceMerchantReturns from '../business/MarketplaceMerchantReturns';
import WorkspaceRoomState from './WorkspaceRoomState';
import BusinessWorkspaceDialog from './BusinessWorkspaceDialog';
import WritingAssistant from '../writing/WritingAssistant';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import '../../styles/ProductManagement.css';

const EMPTY_PRODUCT={name:'',category:'',description:'',price:'',cost:'',sku:''};
const EMPTY_VARIANT={variantName:'',sku:'',priceAdjustment:'0',stock:'0',reorderLevel:'10'};
const major=(value,signed=false)=>{
 const raw=String(value??'').trim();
 if(!(signed?/^-?\d+(?:[.,]\d{1,2})?$/:/^\d+(?:[.,]\d{1,2})?$/).test(raw))return null;
 const n=Number(raw.replace(',','.'));return Math.abs(n)<=1000000?n:null;
};
const whole=(v,signed=false)=>{const s=String(v??'').trim();if(!(signed?/^-?\d+$/:/^\d+$/).test(s))return null;const n=Number(s);return Number.isSafeInteger(n)&&Math.abs(n)<=100000000?n:null;};
const requireRows=v=>{if(!Array.isArray(v)||v.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw Error('Invalid product list');return v;};
function price(p,t){
 if(p.priceRangeMinor){const a=Number(p.priceRangeMinor.min)/100,b=Number(p.priceRangeMinor.max)/100;return Number.isFinite(a)&&Number.isFinite(b)?'HTG '+a.toFixed(2)+(a!==b?' – '+b.toFixed(2):''):t('businessHub.financialAmountUnavailable');}
 return p.currencyCode&&p.price!=null&&Number.isFinite(Number(p.price))?p.currencyCode+' '+Number(p.price).toFixed(2):t('businessHub.financialAmountUnavailable');
}
export function ProductManagement({businessId,scopeKey,canManage=false,canManageMarketplace=false,canViewRetailEvidence=false}){
 return <ProductWorkspace key={scopeKey||businessId} {...{businessId,scopeKey,canManage,canManageMarketplace,canViewRetailEvidence}}/>;
}
function ProductWorkspace({businessId,scopeKey,canManage,canManageMarketplace,canViewRetailEvidence}){
 const {t}=useTranslation();
 const [page,setPage]=useState(0),[searchValue,setSearchValue]=useState(''),[search,setSearch]=useState('');
 const [selectedId,setSelectedId]=useState(null),[dialog,setDialog]=useState(null),[form,setForm]=useState(null),[baseline,setBaseline]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),operation=useRef(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const read=useCallback(async()=>{const {data}=await api.get('/businesses/'+businessId+'/products',{params:{limit:25,page,search:search||undefined}});const total=Number(data.total);if(!Number.isSafeInteger(total)||total<0)throw Error();return {rows:requireRows(data.data),total};},[businessId,page,search]);
 const products=useWorkspaceResource({scopeKey:JSON.stringify([scopeKey,page,search]),enabled:!!businessId,read});
 const readAlerts=useCallback(async()=>requireRows((await api.get('/businesses/'+businessId+'/products/alerts/low-stock')).data.data),[businessId]);
 const alerts=useWorkspaceResource({scopeKey,enabled:!!businessId,read:readAlerts});
 const readDetail=useCallback(async()=>{const {data}=await api.get('/businesses/'+businessId+'/products/'+selectedId);const p=data?.data;if(String(p?.id)!==String(selectedId)||!Array.isArray(p.variants))throw Error();return p;},[businessId,selectedId]);
 const detail=useWorkspaceResource({scopeKey:JSON.stringify([scopeKey,selectedId]),enabled:!!selectedId,read:readDetail});
 const readHistory=useCallback(async()=>requireRows((await api.get('/businesses/'+businessId+'/products/'+selectedId+'/stock-history')).data.data),[businessId,selectedId]);
 const history=useWorkspaceResource({scopeKey:JSON.stringify([scopeKey,selectedId,'history']),enabled:!!selectedId&&detail.data?.inventorySource==='catalog',read:readHistory});
 const p=detail.data,base='/businesses/'+businessId+'/products',rows=products.data?.rows||[];
 useEffect(()=>{if(products.status==='ready'&&page>0&&!rows.length)setPage(Math.max(0,Math.floor((products.data.total-1)/25)));},[products.status,page,rows.length,products.data?.total]);
 const refresh=async()=>{await Promise.all([products.reload(),alerts.reload(),detail.reload(),history.reload()]);};
 function open(kind,fields,row=null){if(!canManage||lock.current)return;setDialog({kind,row});setForm(fields);setBaseline(fields);setError('');operation.current=null;}
 function close(){setDialog(null);setForm(null);setBaseline(null);setError('');operation.current=null;}
 async function mutate(fn,{closeAfter=true}={}){
  if(!canManage||lock.current)return;lock.current=true;setBusy(true);setError('');
  try{await fn();if(!alive.current)return;if(closeAfter)close();await refresh();}
  catch(e){if(alive.current)setError(e?.response?.data?.error||t('common.failedToUpdate'));}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 const set=(name,value)=>setForm(f=>({...f,[name]:value}));
 const catalog=!!p&&p.inventorySource==='catalog';
 const openCreate=()=>open('create',EMPTY_PRODUCT);
 const openEdit=()=>open('edit',{name:p.name,category:p.category,description:p.description||'',price:String(p.price??''),cost:p.cost==null?'':String(p.cost),sku:p.sku,isActive:p.isActive},p);
 const field=(name,label,{required=false,inputMode='text'}={})=><label className="bh-field" key={name}><span>{label}</span><input value={form[name]??''} onChange={e=>set(name,e.target.value)} inputMode={inputMode} required={required} disabled={busy}/></label>;
 async function save(e){
  e.preventDefault();if(!dialog)return;
  if(dialog.kind==='create'||dialog.kind==='edit'){
   const a=major(form.price),cost=form.cost===''?null:major(form.cost);
   if(!form.name.trim()||!form.category.trim()||!form.sku.trim()||a==null||(form.cost!==''&&cost==null)){setError(t('common.fillRequiredFields'));return;}
   const body={name:form.name.trim(),category:form.category.trim(),description:form.description,price:a,...(cost!==null?{cost}:{}),currencyCode:'USD'};
   await mutate(()=>dialog.kind==='create'?api.post(base,{...body,sku:form.sku.trim()}):api.put(base+'/'+dialog.row.id,{...body,isActive:form.isActive,expectedEditVersion:dialog.row.editVersion}));
  }else if(dialog.kind==='variant'){
   const adj=major(form.priceAdjustment,true),stock=whole(form.stock),reorderLevel=whole(form.reorderLevel);
   if(!form.variantName.trim()||!form.sku.trim()||adj===null||stock===null||reorderLevel===null){setError(t('common.fillRequiredFields'));return;}
   await mutate(()=>api.post(base+'/'+dialog.row.id+'/variants',{variantName:form.variantName.trim(),sku:form.sku.trim(),priceAdjustment:adj,stock,reorderLevel}));
  }else if(dialog.kind==='stock'){
   const quantityChange=whole(form.quantityChange,true),reason=form.reason.trim();
   if(!quantityChange||!reason){setError(t('common.fillRequiredFields'));return;}
   const fingerprint=JSON.stringify([p.id,dialog.row.id,quantityChange,reason]);
   if(operation.current?.fingerprint!==fingerprint)operation.current={fingerprint,id:crypto.randomUUID()};
   await mutate(()=>api.put(base+'/'+p.id+'/variants/'+dialog.row.id+'/inventory',{quantityChange,reason,requestId:operation.current.id}));
  }
 }
 return <section className="product-management" data-track-private>
  <header className="pm-header"><h2>{t('products.management')}</h2>{canManage&&<button type="button" className="pm-btn-primary" onClick={openCreate} data-track="ui.4585c3174b.1">+ {t('products.addProduct')}</button>}</header>
  <form className="bh-field" onSubmit={e=>{e.preventDefault();setPage(0);setSearch(searchValue.trim());}}><label>{t('common.search')}<input type="search" value={searchValue} onChange={e=>setSearchValue(e.target.value)} maxLength={200}/></label><button className="bh-btn" type="submit">{t('common.search')}</button></form>
  <section aria-label={t('inventory.lowStockAlerts')}><WorkspaceRoomState resource={alerts} loadingLabel={t('common.loading')}>{alerts.data?.length>0&&<details className="pm-alerts"><summary>{t('inventory.lowStockAlerts')} ({alerts.data.length})</summary>{alerts.data.map(a=><button className="bh-btn" type="button" key={a.variantId} onClick={()=>setSelectedId(a.productId)}>{a.productName} · {a.variantName} · {a.currentStock}/{a.reorderLevel}</button>)}</details>}</WorkspaceRoomState></section>
  <MarketplaceFulfillmentPanel key={scopeKey||businessId} businessId={businessId} scopeKey={scopeKey} canManage={canManageMarketplace}/>
  <MarketplaceMerchantReturns key={scopeKey||businessId} businessId={businessId} canManage={canManageMarketplace}/>
  {canViewRetailEvidence&&<RetailSettlementReviewPanel businessId={businessId} scopeKey={scopeKey}/>}
  <section className="pm-products" aria-label={t('products.management')}><WorkspaceRoomState resource={products} loadingLabel={t('common.loading')}>
   {rows.length===0?<p>{t('products.noProducts')}</p>:<div className="pm-table-scroll" role="region" tabIndex={0} aria-label={t('products.management')}><table className="pm-table"><thead><tr><th>{t('common.name')}</th><th>{t('products.sku')}</th><th>{t('common.price')}</th><th>{t('inventory.stock')}</th><th>{t('common.actions')}</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}>
   <td><strong>{row.name}</strong><small> · {row.category}</small></td><td>{row.sku}</td><td>{price(row,t)}</td>
   <td>{row.inventorySource==='wms'?'WMS · ':''}{row.availableStock==null?t('businessHub.financialAmountUnavailable'):row.availableStock}</td>
   <td><button className="pm-btn-small" type="button" aria-label={t('common.view')+' '+row.name} onClick={()=>setSelectedId(row.id)} data-track="ui.4585c3174b.3"><Eye size={18}/></button></td>
   </tr>)}</tbody></table></div>}
   <p role="status">{products.data?.total??0}</p>{page>0&&<button className="bh-btn" onClick={()=>setPage(v=>v-1)}>{t('reviewW11Learn.previousPage')}</button>}{(page+1)*25<(products.data?.total||0)&&<button className="bh-btn" onClick={()=>setPage(v=>v+1)}>{t('reviewW11Learn.nextPage')}</button>}
  </WorkspaceRoomState></section>
  {selectedId&&<section className="pm-detail"><header className="pm-detail-header"><h3>{p?.name||t('products.management')}</h3><button type="button" className="pm-btn-close" onClick={()=>setSelectedId(null)} aria-label={t('common.close')} data-track="ui.4585c3174b.12"><X size={18}/></button></header>
  <WorkspaceRoomState resource={detail} loadingLabel={t('common.loading')}>{p&&<>
   <p>{p.description}</p><p>{price(rows.find(r=>r.id===p.id)||p,t)} · {p.sku}</p>
   {p.inventorySource==='wms'?<p><Link to="/logistics/warehousing">{t('products.sourceManagedWarehouse')} · {t('inventory.stock')}</Link></p>:<>
   {canManage&&<div className="pm-actions">
    <button className="bh-btn" onClick={openEdit}>{t('common.edit')}</button>
    <button className="bh-btn" onClick={()=>open('variant',EMPTY_VARIANT,p)} data-track="ui.4585c3174b.4">{t('products.addVariant')}</button>
    <button className="bh-btn" disabled={busy||!p.isActive&&!p.isPublished} onClick={()=>mutate(()=>api.post(base+'/'+p.id+(p.isPublished?'/unpublish':'/publish')),{closeAfter:false})}>{t(p.isPublished?'products.unpublishMarketplace':'products.publishMarketplace')}</button>
    <button className="bh-btn danger" disabled={busy} onClick={()=>{if(window.confirm(t('common.confirmDeleteProduct')))mutate(async()=>{await api.delete(base+'/'+p.id);setSelectedId(null);});}} data-track="ui.4585c3174b.5">{t('common.delete')}</button>
   </div>}
   <h4>{t('products.variants')}</h4><div className="pm-table-scroll" tabIndex={0} role="region" aria-label={t('products.variants')}><table className="pm-variant-table"><thead><tr><th>{t('common.name')}</th><th>{t('products.sku')}</th><th>{t('inventory.stock')}</th>{canManage&&<th>{t('common.actions')}</th>}</tr></thead><tbody>{p.variants.map(v=><tr key={v.id}><td>{v.name}</td><td>{v.sku}</td><td>{v.stock}</td>{canManage&&<td><button className="bh-btn" onClick={()=>open('stock',{quantityChange:'',reason:''},v)}>{t('inventory.movementAdjustment')}</button></td>}</tr>)}</tbody></table></div>
   <h4>{t('inventory.stockHistory')}</h4><WorkspaceRoomState resource={history} loadingLabel={t('common.loading')}>
    {history.data?.length?<div className="pm-table-scroll" tabIndex={0} role="region" aria-label={t('inventory.stockHistory')}><table className="pm-variant-table"><tbody>{history.data.map(entry=><tr key={entry.id}><td>{entry.variantName} ({entry.sku})</td><td>{entry.quantityChange>0?'+':''}{entry.quantityChange}</td><td>{entry.reason}</td><td>{new Date(entry.createdAt).toLocaleDateString()}</td></tr>)}</tbody></table></div>:<p>{t('inventory.noStockHistory')}</p>}
   </WorkspaceRoomState></>}
  </>}</WorkspaceRoomState></section>}
  {!dialog&&error&&<p role="alert">{error}</p>}
  {dialog&&canManage&&form&&<BusinessWorkspaceDialog title={t(dialog.kind==='create'?'products.createNew':dialog.kind==='edit'?'common.edit':dialog.kind==='variant'?'products.addVariant':'inventory.movementAdjustment')} busy={busy} dirty={JSON.stringify(form)!==JSON.stringify(baseline)} onClose={close}>
   <form className="pm-dialog-form" onSubmit={save}>
   {['create','edit'].includes(dialog.kind)?<>
    {field('name',t('common.name'),{required:true})}{field('category',t('products.category'),{required:true})}{dialog.kind==='create'&&field('sku',t('products.sku'),{required:true})}
    {field('price',t('common.price')+' · USD',{required:true,inputMode:'decimal'})}{field('cost',t('products.cost')+' · USD',{inputMode:'decimal'})}
    <label className="bh-field">{t('common.description')}<textarea value={form.description} onChange={e=>set('description',e.target.value)} disabled={busy}/></label><WritingAssistant value={form.description} onChange={description=>{if(!lock.current)set('description',description);}} surface="listings" businessId={businessId} disabled={busy}/>{dialog.kind==='edit'&&<label><input type="checkbox" checked={!!form.isActive} onChange={e=>set('isActive',e.target.checked)} disabled={busy}/>{t('businessHub.fieldActive')}</label>}
   </>:dialog.kind==='variant'?<>{field('variantName',t('products.variantName'),{required:true})}{field('sku',t('products.sku'),{required:true})}{field('priceAdjustment',t('products.priceAdjustment')+' · USD',{inputMode:'decimal',required:true})}{field('stock',t('inventory.initialStock'),{required:true,inputMode:'numeric'})}{field('reorderLevel',t('inventory.reorderLevel'),{required:true,inputMode:'numeric'})}</>:<>{field('quantityChange',t('inventory.movementAdjustment'),{required:true,inputMode:'numeric'})}{field('reason',t('bizG56.common.reason'),{required:true})}</>}
   {error&&<p role="alert">{error}</p>}<div className="pm-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel>{t('common.cancel')}</button><button type="submit" className="pm-btn-primary" disabled={busy}>{t(dialog.kind==='create'?'common.create':'common.save')}</button></div>
   </form></BusinessWorkspaceDialog>}
 </section>;
}
export default ProductManagement;

'use strict';
const AppError=require('../utils/appError');
const enabled=()=>process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED==='true';
const unavailable=()=>new AppError('Choose an available product variant',409,'marketplace_variant_unavailable');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function int(v){const n=Number(v);return v!=null&&Number.isSafeInteger(n)?n:null;}
async function catalogVariants(db,marketplaceProductId,{lock=false}={}){
 const {rows:[p]}=await db.query(`SELECT id,business_product_id,price_cents,currency,source FROM marketplace_products WHERE id=$1 AND is_active AND is_available${lock?' FOR UPDATE':''}`,[marketplaceProductId]);
 if(!p)throw unavailable();
 if(!p.business_product_id||p.source!=='business')return [];
 const {rows}=await db.query(`SELECT v.id,v.variant_name,v.sku,v.price_adjustment_cents,i.stock_quantity,i.reserved_quantity,
   COALESCE((SELECT SUM(r.quantity) FROM marketplace_variant_reservations r WHERE r.variant_id=v.id AND r.state='reserved'),0)::int AS marketplace_held
   FROM business_product_variants v LEFT JOIN business_product_inventory i ON i.variant_id=v.id
   JOIN business_products bp ON bp.id=v.product_id AND bp.is_active AND bp.deleted_at IS NULL
   WHERE v.product_id=$1 ORDER BY v.variant_name,v.id${lock?' FOR SHARE OF v,bp':''}`,[p.business_product_id]);
 return rows.map(v=>{
   const base=int(p.price_cents),adj=int(v.price_adjustment_cents??0),stock=int(v.stock_quantity),held=int(v.marketplace_held),other=int(v.reserved_quantity??0);
   const amount=base==null||adj==null?null:base+adj;
   return {variantId:String(v.id),variantLabel:v.variant_name,variantSku:v.sku,unitPriceCents:Number.isSafeInteger(amount)&&amount>0&&amount<=2147483647?amount:null,
    available:stock==null||held==null||other==null||stock<0||held<0||other<0?0:Math.max(0,stock-held-other)};
 });
}
async function resolveSelection(db,marketplaceProductId,variantId,{lock=false,quantity,requireAvailable=true}={}){
 if(variantId!=null&&(!UUID.test(String(variantId))||!enabled()))throw unavailable();
 if(!enabled())return null; // current existing nonvariant workflow unchanged until pilot activation
 const variants=await catalogVariants(db,marketplaceProductId,{lock});
 if(!variants.length){if(variantId!=null)throw unavailable();return null;}
 const chosen=variants.find(v=>same(v.variantId,variantId));
 if(!chosen||!chosen.unitPriceCents||(requireAvailable&&(chosen.available<1||(quantity!=null&&(!Number.isSafeInteger(Number(quantity))||Number(quantity)<1||chosen.available<Number(quantity))))))throw unavailable();
 return chosen;
}
async function selectedLines(db,orderId){return (await db.query(`SELECT l.id,l.product_id,to_jsonb(l)->>'business_variant_id' AS business_variant_id,l.quantity FROM marketplace_order_items l WHERE l.order_id=$1 AND to_jsonb(l)->>'business_variant_id' IS NOT NULL ORDER BY l.product_id,to_jsonb(l)->>'business_variant_id',l.id`,[orderId])).rows;}
async function applySelections(db,items,{lock=false}={}){
 if(!enabled()&&!items.some(i=>i.business_variant_id!=null))return items;
 const result=[];for(const item of items){
   if(item.is_active!==true||item.is_available!==true){result.push(item);continue;}
   const chosen=await resolveSelection(db,item.product_id,item.business_variant_id??null,{lock,requireAvailable:false});
   result.push(chosen?{...item,business_variant_id:chosen.variantId,variant_label_snapshot:chosen.variantLabel,variant_sku_snapshot:chosen.variantSku,variant_base_price_cents:chosen.unitPriceCents,price_cents:chosen.unitPriceCents}:item);
 }
 return result;
}
async function assertReservedVariants(db,orderId){
 const lines=await selectedLines(db,orderId);if(!lines.length)return;
 for(const line of lines){
   const {rows:[hold]}=await db.query(`SELECT r.variant_id,r.quantity,r.state,i.stock_quantity,i.reserved_quantity,
      (SELECT COALESCE(SUM(allh.quantity),0) FROM marketplace_variant_reservations allh WHERE allh.variant_id=r.variant_id AND allh.state='reserved') AS total_held
      FROM marketplace_variant_reservations r JOIN business_product_inventory i ON i.variant_id=r.variant_id WHERE r.order_item_id=$1 FOR UPDATE OF r,i`,[line.id]);
   if(!hold||hold.state!=='reserved'||!same(hold.variant_id,line.business_variant_id)||Number(hold.quantity)!==Number(line.quantity)||Number(hold.stock_quantity)-Number(hold.reserved_quantity??0)<Number(hold.total_held))throw new AppError('Exact reserved variant needs payment reconciliation',409,'checkout_stock_mismatch');
 }
}
async function lockProducts(db,lines){for(const productId of [...new Set(lines.map(l=>String(l.product_id)))].sort())await db.query('SELECT id FROM marketplace_products WHERE id=$1 FOR UPDATE',[productId]);}
async function reserveVariants(db,orderId){
 const lines=await selectedLines(db,orderId);if(!lines.length)return new Set();await lockProducts(db,lines);
 for(const line of lines){
   const {rows:[prior]}=await db.query('SELECT variant_id,quantity,state FROM marketplace_variant_reservations WHERE order_item_id=$1 FOR UPDATE',[line.id]);
   if(prior){if(!same(prior.variant_id,line.business_variant_id)||Number(prior.quantity)!==Number(line.quantity)||prior.state!=='reserved')throw unavailable();continue;}
   try{await db.query('INSERT INTO marketplace_variant_reservations(order_item_id,variant_id,quantity) VALUES($1,$2,$3)',[line.id,line.business_variant_id,line.quantity]);}
   catch(error){if(error.code==='23514')throw unavailable();throw error;}
 }
 return new Set(lines.map(l=>String(l.product_id)));
}
async function stockHistory(db,variantId,change,orderId){
 await db.query(`INSERT INTO business_product_stock_history(variant_id,change_type,quantity_change,reason,reference_type,reference_id)
  VALUES($1,$2,$3,$4,'marketplace_order',$5)`,[variantId,change<0?'sale':'return',change,`Marketplace order ${orderId}`,String(orderId)]);
}
async function restockVariantLine(db,orderItemId,quantity){
 if(!Number.isSafeInteger(Number(quantity))||Number(quantity)<1)throw unavailable();
 const {rows:[line]}=await db.query('SELECT id,order_id,product_id,business_variant_id FROM marketplace_order_items WHERE id=$1',[orderItemId]);
 if(!line?.business_variant_id)return {handled:false,restocked:0};
 await lockProducts(db,[line]);
 const {rows:[r]}=await db.query('SELECT * FROM marketplace_variant_reservations WHERE order_item_id=$1 FOR UPDATE',[orderItemId]);
 if(!r||r.state!=='committed'||!same(r.variant_id,line.business_variant_id)||Number(r.restocked_quantity)+Number(quantity)>Number(r.quantity))throw unavailable();
 await db.query('SELECT variant_id FROM business_product_inventory WHERE variant_id=$1 FOR UPDATE',[r.variant_id]);
 const {rowCount}=await db.query('UPDATE business_product_inventory SET stock_quantity=stock_quantity+$2,updated_at=NOW() WHERE variant_id=$1',[r.variant_id,quantity]);
 if(rowCount!==1)throw unavailable();
 await db.query('UPDATE marketplace_variant_reservations SET restocked_quantity=restocked_quantity+$2,updated_at=NOW() WHERE order_item_id=$1',[orderItemId,quantity]);
 await stockHistory(db,r.variant_id,Number(quantity),line.order_id);
 return {handled:true,restocked:Number(quantity)};
}
async function transitionVariants(db,orderId,target){
 const lines=await selectedLines(db,orderId);if(!lines.length)return new Map();await lockProducts(db,lines);
 const byProduct=new Map();
 const totals=new Map();for(const line of lines)totals.set(String(line.product_id),(totals.get(String(line.product_id))||0)+Number(line.quantity));
 for(const [productId,quantity] of totals){const {rows:[anchor]}=await db.query('SELECT quantity,status FROM marketplace_stock_reservations WHERE order_id=$1 AND product_id=$2 FOR UPDATE',[orderId,productId]);if(!anchor||Number(anchor.quantity)!==quantity)throw unavailable();}
 for(const line of lines){
   const {rows:[r]}=await db.query('SELECT * FROM marketplace_variant_reservations WHERE order_item_id=$1 FOR UPDATE',[line.id]);
   if(!r||!same(r.variant_id,line.business_variant_id)||Number(r.quantity)!==Number(line.quantity))throw unavailable();
   const key=String(line.product_id),current=byProduct.get(key)||0;byProduct.set(key,current);
   if(r.state==='reserved'){
     await db.query('SELECT variant_id FROM business_product_inventory WHERE variant_id=$1 FOR UPDATE',[r.variant_id]);
     if(target==='committed'){
       await db.query("UPDATE marketplace_variant_reservations SET state='committed',updated_at=NOW() WHERE order_item_id=$1",[line.id]);
       const {rowCount}=await db.query('UPDATE business_product_inventory SET stock_quantity=stock_quantity-$2,updated_at=NOW() WHERE variant_id=$1 AND stock_quantity-COALESCE(reserved_quantity,0)>=$2',[r.variant_id,r.quantity]);
       if(rowCount!==1)throw unavailable();
       await stockHistory(db,r.variant_id,-Number(r.quantity),orderId);
     }else if(target==='released'||target==='restocked')await db.query("UPDATE marketplace_variant_reservations SET state='released',updated_at=NOW() WHERE order_item_id=$1",[line.id]);
   }else if(r.state==='committed'&&target==='restocked'){
     const remaining=Number(r.quantity)-Number(r.restocked_quantity);
     if(remaining){await restockVariantLine(db,line.id,remaining);byProduct.set(key,current+remaining);}
   }else if((target==='released'&&r.state==='committed')||(target==='committed'&&r.state==='released'))throw unavailable();
 }
 return byProduct;
}
module.exports={enabled,catalogVariants,resolveSelection,applySelections,assertReservedVariants,reserveVariants,transitionVariants,restockVariantLine};

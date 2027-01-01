'use strict';

// Non-bookable route estimate only. Retail shipping is not a courier tender;
// the actual seller-authorized, separately funded source job lives in Delivery.
const AppError = require('../utils/appError');
const { parseFulfillment } = require('./checkoutFulfillment');
const { assertUsdCheckoutCurrency, assertUsdCheckoutItems } = require('./marketplaceCheckoutCurrency');
const { PACKAGE_TYPES, SERVICE_LEVELS } = require('./localDeliveryPricing');
const { calculateLocalDeliveryQuote } = require('./localDeliveryService');
const { geocodeAddress } = require('../controllers/geoController');
const { loadOperationalPolicy } = require('../pricing/operationalPolicies');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = value => String(value ?? '').trim().replace(/\s+/g,' ').toUpperCase();
const country = value => ['US','USA','UNITED STATES','UNITED STATES OF AMERICA'].includes(clean(value));
const unavailable = () => new AppError('Courier estimates are unavailable for this cart',409,'marketplace_courier_estimate_unavailable');
const enabled = () => process.env.MARKETPLACE_COURIER_ESTIMATE_ENABLED === 'true' && process.env.DELIVERY_SOURCE_BINDINGS_ENABLED === 'true';

function parseInput(body) {
  if (!body || typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['shippingAddress','packageType','weightLbs','serviceLevel'].includes(k))) throw unavailable();
  const address=body.shippingAddress;
  if(!address||typeof address!=='object'||Array.isArray(address)||Object.entries(address).some(([k,v])=>!['street','unit','city','state','zip','country'].includes(k)||typeof v!=='string'||v.length>200))throw unavailable();
  const {shippingAddress,error}=parseFulfillment({fulfillmentMethod:'shipping',shippingAddress:address});
  if(error||!Object.hasOwn(PACKAGE_TYPES,body.packageType)||!Object.hasOwn(SERVICE_LEVELS,body.serviceLevel)||
      typeof body.weightLbs!=='number'||!Number.isFinite(body.weightLbs)||body.weightLbs<=0||body.weightLbs>10000)throw unavailable();
  return {address:shippingAddress,packageType:body.packageType,weightLbs:body.weightLbs,serviceLevel:body.serviceLevel};
}

async function locateExact(address) {
  const located=await geocodeAddress([address.street,address.city,address.state,address.zip,'US'].join(', '));
  // Never substitute a nearby city, ZIP or street. Strict matching can
  // decline unusual addresses; a wrong route must not appear authoritative.
  if(!located||located.lat==null||located.lng==null||!country(located.country)||
     clean(located.addressLine1)!==clean(address.street)||clean(located.city)!==clean(address.city)||
     clean(located.state)!==clean(address.state)||clean(located.zip).slice(0,5)!==clean(address.zip).slice(0,5)||
     !Number.isFinite(Number(located.lat))||!Number.isFinite(Number(located.lng))||
     Math.abs(Number(located.lat))>90||Math.abs(Number(located.lng))>180)throw unavailable();
  return {lat:Number(located.lat),lng:Number(located.lng)};
}

async function estimate(db,{cartId,actorId,body}) {
  if (!enabled()) throw unavailable();
  if (!UUID.test(String(cartId))||!UUID.test(String(actorId)))throw new AppError('Cart not found',404,'cart_not_found');
  const input=parseInput(body);
  // Require the separate source binding migration; never advertise an
  // operational post-purchase integration on a checkout-only deployment.
  const {rows:[readiness]}=await db.query("SELECT to_regclass('public.delivery_source_bindings') IS NOT NULL AS ready");
  if(readiness?.ready!==true)throw unavailable();
  const {rows:[cart]}=await db.query('SELECT id,currency,job_id FROM shopping_carts WHERE id=$1 AND helper_id=$2',[cartId,actorId]);
  if(!cart)throw new AppError('Cart not found',404,'cart_not_found');
  assertUsdCheckoutCurrency(cart.currency);
  // This is ordinary retail, not a helper/job payer checkout. Those require
  // their own review/approval terms before any courier arrangement.
  if(cart.job_id!=null)throw unavailable();
  const {rows:[link]}=await db.query(`SELECT EXISTS(SELECT 1 FROM shared_carts WHERE cart_id=$1 AND customer_id IS NOT NULL)
      OR EXISTS(SELECT 1 FROM marketplace_shared_cart_checkouts WHERE payer_cart_id=$1) AS linked`,[cartId]);
  if(link?.linked!==false)throw unavailable();
  const {rows:items}=await db.query(`SELECT sci.product_id,sci.quantity,to_jsonb(sci)->>'business_variant_id' AS business_variant_id,
      mp.currency AS product_currency,mp.source,mp.is_active,mp.is_available,mp.is_digital,mp.affiliate_url,mp.source_business_id,
      b.id AS seller_id,b.address_street,b.address_city,b.address_state,b.address_zip,b.address_country
      FROM shopping_cart_items sci JOIN marketplace_products mp ON mp.id=sci.product_id
      LEFT JOIN businesses b ON b.id=mp.source_business_id AND b.is_active AND b.deleted_at IS NULL
      WHERE sci.cart_id=$1 ORDER BY sci.id LIMIT 101`,[cartId]);
  if(!items.length||items.length>100)throw unavailable();
  assertUsdCheckoutItems(items);
  const seller=items[0].seller_id;
  if(!seller||items.some(i=>String(i.seller_id)!==String(seller)||i.source!=='business'||i.is_digital!==false||
      i.is_active!==true||i.is_available!==true||i.affiliate_url||!Number.isSafeInteger(Number(i.quantity))||Number(i.quantity)<1))throw unavailable();
  // Check selected variants against the exact authoritative catalog. This
  // doesn't reserve units; cart availability is rechecked by checkout.
  await require('./marketplaceVariants').applySelections(db,items);
  const first=items[0];
  const origin={street:first.address_street,city:first.address_city,state:first.address_state,zip:first.address_zip,country:first.address_country};
  if(!country(origin.country)||!origin.street||!origin.city||!origin.state||!/^\d{5}(-\d{4})?$/.test(clean(origin.zip)))throw unavailable();
  const [from,to,policy]=await Promise.all([locateExact(origin),locateExact(input.address),loadOperationalPolicy(db,'local_delivery')]);
  const result=await calculateLocalDeliveryQuote({origin:from,destination:to,
    originAddress:origin.street,destinationAddress:input.address.street,packageType:input.packageType,weightLbs:input.weightLbs,serviceLevel:input.serviceLevel},
    {operationalPolicy:policy});
  const amount=result.pricing?.cents?.customerTotal;
  const maxMiles=Math.min(300,Math.max(1,Number(process.env.DELIVERY_MAX_ROUTE_MILES)||150));
  if(result.pricing?.currency!=='USD'||!Number.isSafeInteger(amount)||amount<1||
     !Number.isFinite(result.route?.distanceMiles)||result.route.distanceMiles<=0||result.route.distanceMiles>maxMiles)throw unavailable();
  // Deliberately no quote id, acceptance key, source job, driver pay,
  // address, coordinates, payment secret, or checkout-adjustment field.
  return {mode:'estimate_only',currency:'USD',amountCents:amount,bookable:false,charged:false,
    separateSellerBooking:true,distanceApproximate:result.route.fallback===true,
    packageType:input.packageType,weightLbs:input.weightLbs,serviceLevel:input.serviceLevel};
}

async function handle(req,res,next) {
  try {
    const data=await estimate(require('../db'),{cartId:req.params.cartId,actorId:req.user.id,body:req.body});
    res.set('Cache-Control','no-store');
    return res.json({success:true,data});
  } catch(error) { return next(error); }
}

module.exports={enabled,estimate,handle};

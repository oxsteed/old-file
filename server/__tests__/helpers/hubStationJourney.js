'use strict';

// Inside the migrated, isolated Hub fixtures only. Use the actual parcel
// routers, signed identities and PostgreSQL services for every handoff.
// No third-party driver, phone, address, provider or physical parcel.
const express = require('express');
const request = require('supertest');

async function stationJourney({ pool, user, shipment, orderId, buyer, operator, merchant, station, site, packageCode = 'BOX1', reverse = false }) {
  const driver = await user();
  const otherDriver = await user();
  const auth = require('../../middleware/auth');
  const app = express();
  app.use(express.json());
  app.use('/api/parcels', require('../../routes/oxsteedLogistics'));
  app.use('/api/logistics/hub-commerce', require('../../routes/hubCommerce'));
  app.use((err, req, res, next) => {
    res.status(err.statusCode || err.status || 500).json({ code: err.code || 'server_error' });
  });
  const tokens = new Map([operator, buyer, merchant, driver, otherDriver].map(id =>
    [id, auth.generateTokens({id, role: 'customer'}).accessToken]));
  const post = (id, route, body) => {
    const r = request(app).post(route);
    if (id) r.set('Authorization', 'Bearer ' + tokens.get(id));
    return r.send(body || {});
  };
  const parcel = (id, step, body) => post(id, '/api/parcels/shipments/' + shipment + '/' + step, body);
  const shelf = (id, shelfCode = 'A1', label = packageCode) =>
    post(id, '/api/logistics/hub-commerce/orders/' + orderId + '/shelve', {shelfCode, packageCode:label});
  const select = async (sql, args) => (await pool.query(sql, args)).rows;
  const expectCode = async (result, status) => {
    const res = await result;
    if (res.status !== status) throw Error(`Expected HTTP ${status}, got ${res.status} (${res.body.code || 'unknown'})`);
    return res.body;
  };
  await pool.query(`INSERT INTO logistics_driver_profiles(user_id,vehicle_type,bond_currency,bond_minor,status)
     VALUES($1,'moto','HTG',500000,'active'),($2,'moto','HTG',500000,'active')`, [driver, otherDriver]);
  await expectCode(parcel(null, 'pickup-code'), 401);
  await expectCode(parcel(buyer, 'intake', { userId: operator, isAdmin: true }), 403);
  await expectCode(parcel(operator, 'intake', { actualWeightGrams: 100 }), 200);
  const claims = await Promise.all([driver,otherDriver].map(id => parcel(id, 'driver-accept')));
  expect(claims.map(r => r.status).sort()).toEqual([200,409]);
  const winner = claims[0].status === 200 ? driver : otherDriver;
  await expectCode(parcel(winner, 'driver-accept'), 200);
  await expectCode(parcel(winner, 'confirm-handoff'), 403);
  await expectCode(parcel(operator, 'confirm-handoff'), 200);
  await expectCode(parcel(winner, 'arrive'), 200);
  if (!reverse) await expectCode(shelf(operator), 409);
  await expectCode(parcel(operator, 'confirm-handoff'), 200);
  if (reverse) {
    await expectCode(parcel(buyer, 'pickup-code'), 403);
    const {pickupCode} = await expectCode(parcel(merchant, 'pickup-code'), 200);
    // A driver must not commit delivery and release reverse freight before
    // the exact Station clerk has countersigned the physical return.
    await expectCode(parcel(winner, 'deliver', {pickupCode}), 403);
    expect(await select("SELECT status,escrow_state FROM logistics_shipments WHERE id=$1",[shipment]))
      .toEqual([{status:'at_dest_station',escrow_state:'held'}]);
    await expectCode(parcel(operator, 'deliver', {pickupCode}), 200);
    return;
  }
  await expectCode(shelf(buyer), 403);
  await expectCode(shelf(operator, 'A1', 'WRONG'), 409);
  // A mutable arrival state cannot stand in for the driver's signed chain.
  const setDriver = id => pool.query('UPDATE logistics_shipments SET driver_user_id=$2 WHERE id=$1',[shipment,id]);
  await setDriver(winner === driver ? otherDriver : driver);
  await expectCode(shelf(operator), 409);
  await setDriver(winner);
  const adjust = delta => pool.query('UPDATE logistics_shipments SET declared_value_minor=declared_value_minor+$2 WHERE id=$1',[shipment,delta]);
  await adjust(1);
  await expectCode(shelf(operator), 409);
  await adjust(-1);
  const shelves = await Promise.all([shelf(operator), shelf(operator)]);
  expect(shelves.map(r => r.status)).toEqual([200,200]);
  expect(shelves.filter(r => r.body.data.replayed)).toHaveLength(1);
  await expectCode(shelf(operator, 'A2'), 409);
  // The Station-only Hub contract rejects generic home delivery, even
  // if a stale last-mile handoff survived from an earlier software version.
  const logistics = require('../../services/oxsteedLogisticsService');
  await expect(logistics.outForDelivery({shipmentId:shipment,userId:operator})).rejects.toMatchObject({code:'hub_station_pickup_required'});
  await pool.query("UPDATE logistics_shipments SET pending_handoff='last_mile_release',pending_handoff_by=$2,pending_handoff_at=NOW() WHERE id=$1",[shipment,merchant]);
  try {
    await expect(logistics.confirmHandoff({shipmentId:shipment,userId:operator})).rejects.toMatchObject({code:'hub_station_pickup_required'});
  } finally {
    await pool.query("UPDATE logistics_shipments SET pending_handoff=NULL,pending_handoff_by=NULL,pending_handoff_at=NULL WHERE id=$1",[shipment]);
  }
  expect(await select('SELECT status FROM logistics_shipments WHERE id=$1',[shipment])).toEqual([{status:'at_dest_station'}]);
  await expectCode(parcel(merchant, 'pickup-code'), 403);
  const {pickupCode} = await expectCode(parcel(buyer, 'pickup-code'), 200);
  expect(/^\d{6}$/.test(pickupCode)).toBe(true);
  const deliver = () => parcel(operator, 'deliver', {pickupCode});
  const balance = async () => (await select(`SELECT balance_cents,reserved_cents FROM oxsteed_credit_accounts
    WHERE customer_id=$1 AND currency_code='HTG' AND account_type='customer_wallet'`,[buyer]))[0];
  const before = await balance();
  await expectCode(parcel(operator, 'deliver', {pickupCode: pickupCode === '000000' ? '111111' : '000000'}), 403);
  await expectCode(parcel(winner, 'deliver', {pickupCode}), 403);

  // A damaged link must block collection even with the correct private code.
  // Change only disposable fixture data and restore it before the next check.
  const setShelf = async hidden => pool.query(`UPDATE hub_marketplace_shelves
    SET released_at=CASE WHEN $2 THEN NOW() ELSE NULL END WHERE order_id=$1`, [orderId, hidden]);
  await setShelf(true);
  await expectCode(deliver(), 409);
  await setShelf(false);
  await pool.query('UPDATE hub_commerce_destinations SET enabled=false WHERE station_id=$1 AND custody_id=$2',[station,site]);
  const disabled = await deliver();
  expect([403,404,409]).toContain(disabled.status);
  await pool.query('UPDATE hub_commerce_destinations SET enabled=true WHERE station_id=$1 AND custody_id=$2',[station,site]);
  // Exercise a database failure *after* the charge, inside the same transaction.
  // This test owns a disposable clone. Leave the original constraints enabled.
  await pool.query('ALTER TABLE hub_marketplace_shelves ADD CONSTRAINT test_receipt_failure CHECK (released_at IS NULL) NOT VALID');
  try {
    await expectCode(deliver(), 500);
  } finally {
    await pool.query('ALTER TABLE hub_marketplace_shelves DROP CONSTRAINT test_receipt_failure');
  }
  expect(await balance()).toEqual(before);
  expect(await select("SELECT 1 FROM hub_financial_orders WHERE order_id=$1 AND state='captured'", [orderId])).toHaveLength(0);
  const pickups = await Promise.all([deliver(), deliver()]);
  expect(pickups.map(r => r.status)).toEqual([200,200]);
  expect(pickups.filter(r => r.body.replayed)).toHaveLength(1);
  expect(await select("SELECT 1 FROM logistics_custody_events WHERE shipment_id=$1 AND event_type='delivered'", [shipment])).toHaveLength(1);
  expect(await select('SELECT 1 FROM hub_marketplace_shelves WHERE order_id=$1 AND released_at IS NOT NULL',[orderId])).toHaveLength(1);
  return before;
}

module.exports = { stationJourney };

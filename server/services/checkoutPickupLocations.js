// D-3164: pickup location truth for cart checkout. One place decides
// whether pickup can complete: every item's seller business must have a
// name and a street+city address on file. Unknown means pickup is not
// orderable, never a window/code with nowhere to go.
function clean(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }

function buildPickupLocations(items) {
  const bySeller = new Map();
  for (const item of items || []) {
    const key = item.source_business_id == null ? 'unknown' : String(item.source_business_id);
    if (!bySeller.has(key)) {
      const address = {
        street: clean(item.pickup_street), city: clean(item.pickup_city),
        state: clean(item.pickup_state), zip: clean(item.pickup_zip),
        country: clean(item.pickup_country),
      };
      const name = clean(item.pickup_business_name);
      bySeller.set(key, {
        sellerBusinessId: item.source_business_id ?? null,
        known: Boolean(item.source_business_id != null && name && address.street && address.city),
        name, address,
        phone: clean(item.pickup_phone),
        hours: Array.isArray(item.pickup_hours) ? item.pickup_hours : [],
        itemNames: [],
      });
    }
    bySeller.get(key).itemNames.push(item.name);
  }
  const locations = [...bySeller.values()];
  return { locations, pickupAvailable: locations.length > 0 && locations.every((l) => l.known) };
}

const PICKUP_JOIN = `
  LEFT JOIN businesses pb ON pb.id = mp.source_business_id AND pb.deleted_at IS NULL
  LEFT JOIN LATERAL (
    SELECT json_agg(json_build_object('dayOfWeek', bh.day_of_week, 'startTime', bh.start_time, 'endTime', bh.end_time, 'isClosed', bh.is_closed) ORDER BY bh.day_of_week) AS hours
    FROM business_hours bh WHERE bh.business_id = pb.id
  ) ph ON TRUE`;
const PICKUP_COLUMNS = `
  pb.business_name AS pickup_business_name, pb.address_street AS pickup_street,
  pb.address_city AS pickup_city, pb.address_state AS pickup_state,
  pb.address_zip AS pickup_zip, pb.address_country AS pickup_country,
  pb.phone AS pickup_phone, ph.hours AS pickup_hours, pb.user_id AS pickup_owner_id,
  pb.tca_registered AS pickup_tca_registered`;

module.exports = { buildPickupLocations, PICKUP_JOIN, PICKUP_COLUMNS };

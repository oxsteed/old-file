const TRACKING = /^OXL-[0-9A-F]{10}$/;
const PARTY_ROLES = new Set(['sender', 'recipient', 'driver', 'origin_station', 'dest_station']);
const isRow = row => row && typeof row === 'object' && !Array.isArray(row);
const validId = id => typeof id === 'string' && id.length > 0;
function uniqueRows(rows) {
  return Array.isArray(rows) && rows.every(row => isRow(row) && validId(row.id))
    && new Set(rows.map(row => row.id)).size === rows.length;
}

// The server's scoped recent list identifies the authenticated caller.
// A missing/malformed/other-user response is not a valid empty list.
export function authorizedParcelRows(data, viewerId) {
  if (!validId(viewerId) || data?.userId !== viewerId || !uniqueRows(data.shipments)
      || data.shipments.some(row => !Array.isArray(row.roles) || row.roles.length === 0
        || row.roles.some(role => !PARTY_ROLES.has(role)))) {
    throw Error('Missing scoped parcel list');
  }
  return data.shipments;
}

// Only the signed-in /stations endpoint's active-only directory is used.
// This assertion cannot turn its bounded result into a global directory.
export function activeStationRows(data) {
  if (!uniqueRows(data?.stations) || data.stations.some(row => typeof row.name !== 'string'
        || !row.name.trim() || typeof row.country_code !== 'string' || !/^[A-Z]{2}$/.test(row.country_code)
        || (row.territory != null && typeof row.territory !== 'string')
        || (Object.hasOwn(row, 'status') && row.status !== 'active'))) {
    throw Error('Missing active Station directory');
  }
  return data.stations;
}

// Only a public tracking number and the active Station's public location
// enter the print document. Never clone the workspace or print its controls.
export function stationReference(shipment, stations) {
  // Missing pending/storage fields are not proof of received custody.
  // The real server presents explicit null/false for a clear handoff and
  // a boolean for the storage hold. A reference is still not authorization.
  if (!isRow(shipment) || shipment.status !== 'at_dest_station' || shipment.pending_handoff !== null
      || shipment.pending_handoff_by_me !== false || shipment.storage_hold_expired !== false
      || !Array.isArray(shipment.roles)
      || shipment.roles.some(role => !PARTY_ROLES.has(role))
      || !shipment.roles.some(role => ['recipient', 'sender', 'dest_station'].includes(role))
      || typeof shipment.tracking_code !== 'string' || !TRACKING.test(shipment.tracking_code)
      || !validId(shipment.dest_station_id) || !Array.isArray(stations)) return null;
  const matches = stations.filter(item => item?.id === shipment.dest_station_id);
  if (matches.length !== 1) return null;
  const [station] = matches;
  if (typeof station.name !== 'string' || !station.name.trim() || !/^[A-Z]{2}$/.test(station.country_code)
      || (station.territory != null && typeof station.territory !== 'string')
      || (Object.hasOwn(station, 'status') && station.status !== 'active')) return null;
  return {
    code: shipment.tracking_code,
    location: [station.name.trim(), station.territory?.trim(), station.country_code].filter(Boolean).join(' · '),
  };
}

export function printStationReference({ code, location }, t, i18n) {
  if (typeof code !== 'string' || !TRACKING.test(code) || typeof location !== 'string' || !location.trim()) throw Error('Invalid tracking reference');
  const frame = document.createElement('iframe');
  frame.className = 'dpx-reference-frame';
  frame.title = t('oxsteedParcels.referenceTitle');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.append(frame);
  let fallback;
  try {
    const doc = frame.contentDocument;
    doc.documentElement.lang = i18n.language;
    doc.documentElement.dir = i18n.dir();
    doc.title = frame.title;
    const style = doc.createElement('style');
    style.textContent = `
      body { color: #14233d; font: 12pt/1.5 system-ui, sans-serif; margin: 0; }
      main { max-width: 105mm; padding: 6mm; border: 1pt solid; border-block-start: 4pt solid; break-inside: avoid; }
      h1 { font-size: 17pt; line-height: 1.2; margin: 0 0 5mm; }
      p { margin: 4mm 0 0; overflow-wrap: anywhere; }
      strong { display: block; font: bold 17pt monospace; letter-spacing: 0.02em; text-align: start; }
      bdi { display: block; font-weight: bold; }
    `;
    doc.head.append(style);
    const card = doc.createElement('main');
    doc.body.append(card);
    function add(tag, text) {
      const element = doc.createElement(tag);
      element.textContent = text;
      card.append(element);
      return element;
    }
    add('h1', frame.title);
    add('p', t('oxsteedParcels.destStation'));
    add('bdi', location);
    add('p', t('oxsteedParcels.trackingCode'));
    add('strong', code).dir = 'ltr';
    add('p', t('oxsteedParcels.referenceHelp'));
    // Some print dialogs return before the user has closed the preview.
    fallback = window.setTimeout(() => frame.remove(), 120000);
    frame.contentWindow.addEventListener('afterprint', () => {
      window.clearTimeout(fallback);
      frame.remove();
    }, { once: true });
    frame.contentWindow.print();
  } catch (err) {
    window.clearTimeout(fallback);
    frame.remove();
    throw err;
  }
}

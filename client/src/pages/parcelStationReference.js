// Only a public tracking number and the active Station's public location
// enter the print document. Never clone the workspace or print its controls.
export function stationReference(shipment, stations) {
  if (shipment.status !== 'at_dest_station' || shipment.pending_handoff
      || !Array.isArray(shipment.roles)
      || !shipment.roles.some(role => ['recipient', 'sender', 'dest_station'].includes(role))
      || typeof shipment.tracking_code !== 'string' || !/^OXL-[0-9A-F]{10}$/.test(shipment.tracking_code)
      || !shipment.dest_station_id) return null;
  const station = stations.find(item => item.id === shipment.dest_station_id);
  if (!station?.name?.trim() || !/^[A-Z]{2}$/.test(station.country_code)) return null;
  return {
    code: shipment.tracking_code,
    location: [station.name, station.territory, station.country_code].filter(Boolean).join(' · '),
  };
}

export function printStationReference({ code, location }, t, i18n) {
  const frame = document.createElement('iframe');
  frame.className = 'dpx-reference-frame';
  frame.title = t('oxsteedParcels.referenceTitle');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.append(frame);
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
    const fallback = window.setTimeout(() => frame.remove(), 120000);
    frame.contentWindow.addEventListener('afterprint', () => {
      window.clearTimeout(fallback);
      frame.remove();
    }, { once: true });
    frame.contentWindow.print();
  } catch (err) {
    frame.remove();
    throw err;
  }
}

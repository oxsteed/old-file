// Match the server's marked core endpoints and legacy earliest-ID fallback.
// Unknown/invalid plans cannot authorize final proof.
export function deliveryStopPlan(job, stops = []) {
  const ordered = [...stops].sort((a,b) => Number(a.stop_order)-Number(b.stop_order));
  const core = new Set();
  for (const type of ['pickup','dropoff']) {
    const rows = ordered.filter(s => s.stop_type === type);
    const marked = rows.filter(s => s.is_core === true);
    const sorted = [...rows].sort((a,b) => {
      const x = /^\d+$/.test(String(a.id)) ? BigInt(a.id) : 0n;
      const y = /^\d+$/.test(String(b.id)) ? BigInt(b.id) : 0n;
      return x < y ? -1 : x > y ? 1 : 0;
    });
    if (marked.length > 1 || !rows.length) return { valid:false, core, ordered, extras:[], pendingExtras:[], proofReady:false };
    core.add(String((marked[0] || sorted[0]).id));
  }
  const pickup = ordered.find(s=>core.has(String(s.id)) && s.stop_type==='pickup');
  const dropoff = ordered.find(s=>core.has(String(s.id)) && s.stop_type==='dropoff');
  const extras = ordered.filter(s => !core.has(String(s.id)));
  const pendingExtras = extras.filter(s => s.status === 'pending');
  const canWork = ['assigned','picked_up','in_transit'].includes(job?.status) && job?.dispatch_state !== 'exception';
  const hasCustody = ['picked_up','in_transit'].includes(job?.status) && canWork;
  return {valid:true,core,ordered,pickup,dropoff,extras,pendingExtras,canWork,hasCustody,
    proofReady: hasCustody && job.status==='in_transit' && !pendingExtras.length &&
      (pickup.status==='completed'||(pickup.status==='pending'&&Boolean(job.picked_up_at))) && dropoff.status!=='skipped'};
}

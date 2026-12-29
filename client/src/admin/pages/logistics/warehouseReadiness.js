// Read-only presentation of the existing authenticated WMS API. No
// assertion here is an operations grant or evidence of physical inventory.
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text = v => typeof v === 'string' && v.trim().length > 0;
const positive = v => Number.isSafeInteger(v) && v > 0;
const unique = rows => new Set(rows.map(r=>r.id)).size===rows.length;
const assignmentsValid = (r, viewerId) => r && uuid(r.id) && uuid(r.tenant_id) && uuid(r.client_id)
  && positive(r.warehouse_id) && r.user_id===viewerId && uuid(viewerId)
  && text(r.warehouse_code) && text(r.warehouse_name) && text(r.operator_name)
  && typeof r.country==='string' && /^[A-Z]{2}$/.test(r.country)
  && (r.owner_kind==='merchant' ? positive(r.business_id)&&text(r.business_name) : r.owner_kind==='oxsteed'&&r.business_id===null)
  && ['can_adjust','can_review','can_configure','is_cold_storage'].every(k=>typeof r[k]==='boolean')
  && (r.policy_version===null || positive(r.policy_version));

function scopedSetup(data, selected, viewerId){
  const s=data?.scope;
  if(!assignmentsValid(s,viewerId) || !['id','tenant_id','client_id','warehouse_id','owner_kind','business_id','country'].every(k=>s[k]===selected[k])
    || !Array.isArray(data.bins) || !Array.isArray(data.asns) || !Array.isArray(data.policies)
    || !data.bins.every(b=>b && uuid(b.id) && b.bucket==='receiving') || !unique(data.bins)
    || !data.asns.every(a=>a && uuid(a.id) && text(a.code)) || !unique(data.asns)
    || (s.policy_version===null ? data.policies.length!==0 :
      data.policies.length!==1 || !positive(data.policies[0]?.version) || data.policies[0].version!==s.policy_version))
    throw Error('Invalid WMS receiving setup scope');
  // No item/audit rows or identifiers exposed in the setup status.
  return {policyVersion:s.policy_version,receivingBins:data.bins.length,openNotices:data.asns.length};
}
async function withPendingRead(read){
  try {return {status:'available',data:await read()};}
  catch(error){
    if(error?.response?.status===503 && error.response?.data?.code==='wms_pending')
      return {status:'pending',data:null};
    throw error;
  }
}
export async function readAssignments(axios,viewerId){
  return withPendingRead(async()=>{
    if(!uuid(viewerId))throw Error('Missing WMS viewer');
    const rows=(await axios.get('/logistics/warehouse-custody')).data?.data;
    if(!Array.isArray(rows)||!rows.every(r=>assignmentsValid(r,viewerId))||!unique(rows))throw Error('Invalid WMS assignments');
    return rows;
  });
}
export async function readReceivingSetup(axios,selected,viewerId){
  return withPendingRead(async()=>{
    if(!assignmentsValid(selected,viewerId))throw Error('Invalid WMS selected scope');
    const response=await axios.get('/logistics/warehouse-custody/'+encodeURIComponent(selected.id)+'/receiving/setup');
    return scopedSetup(response.data?.data,selected,viewerId);
  });
}

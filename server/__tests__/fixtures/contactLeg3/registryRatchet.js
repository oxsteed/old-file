'use strict';
// Inert proposal, never imported by active registry generator or runtime.
// A separately approved post-drop release may adopt this check, after owner
// catalog and complete writer/read gate evidence. The current registry MUST
// fail this test function because its legacy columns remain intentionally.
function canonicalContactReappearance(registry){
  const cols=registry?.tables?.['public.users'];
  if(!cols)return ['missing public.users registry'];
  const errors=[];
  for(const field of ['email','phone']){
    if(Object.hasOwn(cols,field))errors.push('public.users.'+field+' plaintext column present');
    if((registry.debtBaseline||[]).includes('public.users.'+field))errors.push('public.users.'+field+' still in debt baseline');
    if(cols[field+'_encrypted']?.[1]!=='encrypted')errors.push('missing encrypted '+field);
    if(cols[field+'_blind_index']?.[1]!=='hashed')errors.push('missing blind index '+field);
  }
  if(cols.is_internal_contact_domain?.[0]!=='O1'||cols.contact_phone_us_shape?.[0]!=='O1')errors.push('operational metadata classification missing');
  return errors;
}
module.exports={canonicalContactReappearance};

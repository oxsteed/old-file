'use strict';

// The offline grammar is deliberately smaller than every live service API.
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function validateSubmission(c) {
  const draft=c?.action==='draft';
  if (!c || !uuid(c.requestId) || !uuid(c.deskId) || Object.keys(c).length!==4 ||
      !['requestId','deskId','action',draft?'reason':'parcelId'].every(k=>Object.hasOwn(c,k)) ||
      !(draft?['service_issue','missing_proof'].includes(c.reason):c.action==='scan' && uuid(c.parcelId)))
    throw Object.assign(new Error('Draft or scan reference required'),{code:'input'});
}
module.exports={validateSubmission};

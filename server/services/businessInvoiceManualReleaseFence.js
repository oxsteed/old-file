'use strict';
// Fixed product-specific adapter; one common root-owned scope control.
const core=require('./scopedReleaseFence');
const scope='businessInvoiceManual';
const fence=core.forScope(scope);
module.exports={wrap:fence.wrap,localStatus:core.localStatus(scope),
  createFence:options=>core.createFence(scope,options),decodeState:core.decodeState,localOnly:core.localOnly};

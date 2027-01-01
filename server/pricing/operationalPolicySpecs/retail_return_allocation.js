'use strict';
// Deliberately inactive by default. An independent reviewed effective policy
// enables the exact original tender/component allocation for future orders.
// V1 refunds allocated original freight with the returned units; withholding
// freight needs a separately reviewed customer-visible policy.
module.exports={
 label:'Retail return allocation (US physical goods)',
 currency:'USD',
 defaults:Object.freeze({enabled:0,refund_original_freight:1}),
 fields:Object.freeze([
  {key:'enabled',label:'Enable original line allocation for newly accepted orders (0/1)',unit:'flag',min:0,max:1},
  {key:'refund_original_freight',label:'Return allocated original freight (required in v1)',unit:'flag',min:1,max:1}
 ]),
 validate:v=>v.refund_original_freight===1,
};

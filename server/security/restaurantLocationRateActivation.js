'use strict';
// Only the two existing default-null INSERT producers are staged. Non-null
// external setter inventory and SQL payroll/forecast/snapshot readers block activation.
module.exports=Object.freeze({dualWrite:false,ownerMaintenance:false});

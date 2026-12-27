'use strict';

// Source-only release gate. A separate reviewed change is required after owner
// verification; environment configuration cannot enable strict reads.
module.exports = Object.freeze({ PROPERTY_VENDOR_STRICT_READ: false });

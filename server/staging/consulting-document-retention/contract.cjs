'use strict';
// Deliberately detached: the existing route and cleanup service do not import
// this module. No provider SDK, DB config, or environment opt-in is allowed.
const activation=Object.freeze({reservationWrites:false,encryptedObjectWrites:false,authenticatedContentReads:false,providerDeletion:false,retentionRetirement:false});
function refuse(){throw Object.assign(new Error('Consulting private documents are not ready for staged operations'),{code:'consulting_document_stage_unavailable'});}
module.exports=Object.freeze({activation,reserveSource:refuse,commitMetadata:refuse,readContent:refuse,deleteProviderObject:refuse});

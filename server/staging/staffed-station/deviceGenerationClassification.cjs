'use strict';
// Proposed, not registered or installed; no raw token or canonical hash is copied.
module.exports=Object.freeze({
 'staffed_station.binding_generations.binding_id':['O1','plaintext-justified','Immutable scoped binding FK for exact credential generation checks'],
 'staffed_station.binding_generations.credential_fingerprint':['S1','hashed','SHA-256 of canonical high-entropy device token hash, comparison only; no credential lookup or disclosure'],
});

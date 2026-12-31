'use strict';
// One exact legacy/current fingerprint domain shared by source writer and
// staged congruence verifier. Do not change this domain or normalization.
function normalizeAccountNumber(value){
 return String(value??'').replace(/[\s-]/g,'').toUpperCase();
}
function fingerprintInput({countryCode,bankCode,accountNumber}){
 return `credit-payout-destination:v1:${countryCode}:${(bankCode||'').toUpperCase()}:${normalizeAccountNumber(accountNumber)}`;
}
module.exports=Object.freeze({normalizeAccountNumber,fingerprintInput});

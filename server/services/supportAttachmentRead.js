'use strict';
const { extractKeyFromStoredUrl, knownObjectKeyFromUrl, logicalPracticeObjectKey } = require('../utils/storage');
const { getPublicSiteUrl } = require('../utils/publicSiteUrl');

// Historical support URLs have no canonical object ownership receipt.
// Preserve only the exact, still-valid legacy bearer; never mint, fetch,
// or recover authority from a raw key or an arbitrary URL origin.
function legacySupportBearer(value, now=Date.now(), expectedKey=null) {
  if (typeof value !== 'string' || !value || value.startsWith('private://')) return null;
  try {
    let key, expires;
    const relative=value.startsWith('/api/storage/files/');
    const parsed=new URL(value,'https://support-relative.invalid');
    if(parsed.username||parsed.password||parsed.hash) return null;
    if(parsed.pathname.startsWith('/api/storage/files/')){
      const known=[getPublicSiteUrl(),process.env.APP_URL,process.env.CLIENT_URL].map(v=>{try{return new URL(v).origin;}catch{return null;}}).filter(Boolean);
      if(!relative && (!known.includes(parsed.origin)||parsed.protocol!=='https:'))return null;
      const exp=parsed.searchParams.get('exp'),sig=parsed.searchParams.get('sig');
      if(parsed.searchParams.getAll('exp').length!==1||parsed.searchParams.getAll('sig').length!==1||!/^\d{1,12}$/.test(exp||'')||!(/^[a-f0-9]{64}$/i.test(sig||'')))return null;
      expires=Number(exp)*1000;key=extractKeyFromStoredUrl(value);
    }else{
      if(parsed.protocol!=='https:'||relative)return null;
      key=knownObjectKeyFromUrl(value);
      // Configured S3-compatible path-style URLs include the bucket as
      // the first path component. Strip only the exact configured bucket
      // on the exact configured HTTPS origin, never a caller chosen host.
      const endpoint=process.env.AWS_S3_ENDPOINT||process.env.S3_ENDPOINT;
      const bucket=process.env.AWS_S3_BUCKET||process.env.S3_BUCKET;
      if(endpoint&&bucket&&key?.startsWith(bucket+'/')&&parsed.origin===new URL(endpoint).origin)key=key.slice(bucket.length+1);
      const stamp=parsed.searchParams.get('X-Amz-Date'),ttl=parsed.searchParams.get('X-Amz-Expires'),sig=parsed.searchParams.get('X-Amz-Signature');
      if(['X-Amz-Date','X-Amz-Expires','X-Amz-Signature'].some(k=>parsed.searchParams.getAll(k).length!==1)
       ||!/^\d{8}T\d{6}Z$/.test(stamp||'')||!/^\d{1,6}$/.test(ttl||'')||!(/^[a-f0-9]{64}$/i.test(sig||'')))return null;
      const start=Date.parse(stamp.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,'$1-$2-$3T$4:$5:$6Z'));
      if(!Number.isFinite(start)||start>now||Number(ttl)<1||Number(ttl)>604800)return null;
      expires=start+Number(ttl)*1000;
    }
    const logical=key&&logicalPracticeObjectKey(key);
    return logical?.startsWith('support-conversations/')&&(expectedKey===null||key===expectedKey)&&Number.isFinite(expires)&&expires>now?value:null;
  }catch{return null;}
}
async function hydrateSupportAttachment(row) {
  if (!row) return row;
  const { __attachment_retained: retained, ...visible } = row;
  if (!visible.attachment_url) return visible;
  if (retained!==true || visible.redacted_at) return {...visible,attachment_url:null,attachment_name:null};
  return {...visible,attachment_url:legacySupportBearer(visible.attachment_url)};
}
async function safeSupportMessage(row) {
  if (!row) return row;
  const { original_content, ...visible } = row;
  return hydrateSupportAttachment(visible);
}
function isFreshSupportBearer(value,key){return typeof key==='string'&&legacySupportBearer(value,Date.now(),key)===value&&value!==null;}
module.exports = { hydrateSupportAttachment, safeSupportMessage, isFreshSupportBearer };

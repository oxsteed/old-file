// Persist only opaque operation ID and a scoped digest of the intent. The
// file is hashed in bounded chunks, never persisted; caption/selected dishes
// are included only in the digest. Clear only after durable acknowledgement.
const TTL=7*24*60*60*1000;
const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');
export async function pendingRestaurantMediaUpload({scope,file,kind,caption,dishIds,storage=globalThis.localStorage,crypto=globalThis.crypto,locks=globalThis.navigator?.locks,now=Date.now()}){
  if(!scope||!file||!storage||!crypto?.subtle||!crypto?.randomUUID)throw Error('Upload recovery unavailable');
  const chunks=[];
  for(let offset=0;offset<file.size;offset+=1024*1024){
    chunks.push(hex(await crypto.subtle.digest('SHA-256',await file.slice(offset,offset+1024*1024).arrayBuffer())));
  }
  const fingerprint=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([scope,kind,file.size,chunks,caption,[...dishIds].map(String).sort()]))));
  const prefix='ox.restaurant.media.pending.'+encodeURIComponent(scope)+'.';
  const key=prefix+fingerprint;
  const reserve=()=>{
    for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(!k?.startsWith(prefix))continue;try{if(JSON.parse(storage.getItem(k)||'null')?.expiresAt<=now)storage.removeItem(k);}catch{storage.removeItem(k);}}
    let prior;
    try{prior=JSON.parse(storage.getItem(key)||'null');}catch{prior=null;}
    if(prior?.expiresAt>now&&typeof prior.id==='string')return prior.id;
    const id=crypto.randomUUID();
    storage.setItem(key,JSON.stringify({id,expiresAt:now+TTL}));
    return id;
  };
  const id=locks?.request?await locks.request(key,reserve):reserve();
  return {id,clear(){
    try {if(JSON.parse(storage.getItem(key)||'null')?.id===id)storage.removeItem(key);}
    catch{/* acknowledgement is durable, a retained key safely replays */}
  }};
}

// Existing on-click legacy URL remint or strictly authenticated object bytes.
// No storage keys or bearer ciphertext. Scope guard runs after every await.
export async function downloadFranchiseDocument({get,path,document:doc,current,signal}) {
  const active=()=>!signal?.aborted&&current();
  if(!active())return false;
  let win=doc.download_authenticated===true?null:window.open('','_blank','noopener');
  try{
    const response=await get(path,{signal});
    if(!active()){win?.close();return false;}
    const result=response?.data;
    if(result?.download_authenticated===true){
      if(result.download_url!==null)throw Error('Invalid authenticated download');
      win?.close();win=null;
      const size=result.size_bytes;
      if(!Number.isSafeInteger(size)||size<1||size>10*1024*1024)throw Error('Invalid document size');
      const {data:blob}=await get(path,{params:{content:1},responseType:'blob',signal});
      if(!active())return false;
      if(!(blob instanceof Blob)||blob.size!==size)throw Error('Invalid document');
      const url=URL.createObjectURL(blob);
      try{
        const link=document.createElement('a');
        link.href=url;
        link.download=String(result.file_name||'document').replace(/[^A-Za-z0-9._ -]/g,'_');
        document.body.appendChild(link);try{link.click();}finally{link.remove();}
      }finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      return true;
    }
    if(doc.download_authenticated===true||!result?.download_url)throw Error('No download URL');
    if(win)win.location.href=result.download_url;else window.location.href=result.download_url;
    return true;
  }catch(error){
    win?.close();
    if(!active())return false;
    throw error;
  }
}

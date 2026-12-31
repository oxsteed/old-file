'use strict';

// Only actual server disk-multer handlers register files. Never unlink a path
// supplied in a request field, storage key, or arbitrary controller object.
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const logger=require('./logger');
const owners=new WeakMap();

function registerDiskUploadCleanup(req,res) {
  const file=req.file;
  if(!file || typeof file.path!=='string'||typeof file.destination!=='string'||typeof file.filename!=='string')return;
  const destination=path.resolve(file.destination),target=path.resolve(file.path),relative=path.relative(path.resolve(os.tmpdir()),destination);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||
      path.basename(file.filename)!==file.filename||target!==path.resolve(destination,file.filename)||target===destination)return;
  let done=false,pending=null;
  const clean=()=>{
    if(done)return Promise.resolve();
    if(pending)return pending;
    pending=fs.rm(target,{force:true}).then(()=>{done=true}).catch(err=>{
      logger.warn('Request temporary upload cleanup failed',{code:err.code||'cleanup_failed'});
    }).finally(()=>{pending=null});
    return pending;
  };
  owners.set(file,clean);
  // finish covers a downstream early return/error; close covers a lost
  // connection. Both are idempotent and the controller's finally is retained.
  res.once?.('finish',()=>{void clean()});
  res.once?.('close',()=>{void clean()});
  if(req.aborted||res.destroyed||res.writableEnded)void clean();
}
async function discardDiskUploads(files){
  await Promise.allSettled(files.map(file=>owners.get(file)?.()));
}
module.exports={registerDiskUploadCleanup,discardDiskUploads};

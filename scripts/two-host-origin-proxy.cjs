'use strict';
// Trusted control-plane TCP proxy; the app is never given write access to the
// pointer directory. No HTTP rewrite, credentials, Docker API or public port.
const net=require('node:net');const fs=require('node:fs');const path=require('node:path');
const HOSTS=Object.freeze({
 cloud:/^(?:ox-prod-wms-acl-web|ox-prod-release-[a-f0-9]{12}-(?:web|bridge-web))$/,
 mac:/^(?:ox-mac-secondary-wms-acl-web|ox-mac-release-[a-f0-9]{12}-(?:web|bridge-web))$/,
});
function validateTarget(origin,value){
 if(!Object.hasOwn(HOSTS,origin)||typeof value!=='string'||!HOSTS[origin].test(value))throw Error('invalid release origin pointer');
 return value;
}
function readTarget(file,origin){
 const s=fs.lstatSync(file);if(!s.isFile()||s.size>120)throw Error('invalid release origin file');
 return validateTarget(origin,fs.readFileSync(file,'utf8').trim());
}
function createOriginProxy({origin,read,connect=host=>net.createConnection({host,port:5000}),log=()=>{}}){
 let current=validateTarget(origin,read());
 const connections=new Map();
 const server=net.createServer(socket=>{
  // Every new TCP connection observes the atomic pointer. Invalid changes
  // cannot redirect traffic or tear down the last known-good origin.
  try{const next=validateTarget(origin,read());if(next!==current){current=next;log('origin pointer switched');}}
  catch{log('invalid pointer; retained last known-good target');}
  const target=current;
  let upstream;try{upstream=connect(target);}catch{socket.destroy();return;}
  const pair={socket,upstream,target};connections.set(socket,pair);
  const cleanup=()=>{connections.delete(socket);socket.destroy();upstream.destroy();};
  socket.on('error',cleanup);upstream.on('error',cleanup);socket.on('close',cleanup);upstream.on('close',cleanup);
  socket.pipe(upstream);upstream.pipe(socket);
 });
 return {server,current:()=>current,connectionCounts:()=>{
  const counts={};for(const p of connections.values())counts[p.target]=(counts[p.target]||0)+1;return counts;
 },close:()=>{for(const p of connections.values()){p.socket.destroy();p.upstream.destroy();}return new Promise(resolve=>server.close(resolve));}};
}
function switchTarget({origin,file,expected,target}){
 if(!path.isAbsolute(file)||expected===target)throw Error('invalid switch request');
 validateTarget(origin,expected);validateTarget(origin,target);
 // A dedicated operations lock serializes writes, independently of the
 // release controller. Never overwrite an unexpected serving pointer.
 const lock=file+'.lock',fd=fs.openSync(lock,'wx',0o600),tmp=file+'.next';let created=false;
 try{
  if(readTarget(file,origin)!==expected)throw Error('origin switch compare-and-set failed');
  const out=fs.openSync(tmp,'wx',0o644);created=true;
  try{fs.fchmodSync(out,0o644);fs.writeFileSync(out,target+'\n');fs.fsyncSync(out);}finally{fs.closeSync(out);}
  fs.renameSync(tmp,file);
  const dir=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
 }finally{fs.closeSync(fd);fs.unlinkSync(lock);if(created&&fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
if(require.main===module){
 const [op,origin,file,expected,target]=process.argv.slice(2);
 try{
  if(!path.isAbsolute(file||''))throw Error('absolute pointer file required');
  if(op==='serve'&&process.argv.length===5){
   const proxy=createOriginProxy({origin,read:()=>readTarget(file,origin),log:msg=>console.warn(msg)});
   proxy.server.listen(5000,'0.0.0.0');
   for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{proxy.close().then(()=>process.exit(0));});
  }else if(op==='switch'&&process.argv.length===7){switchTarget({origin,file,expected,target});console.log('origin pointer switched');}
  else throw Error('invalid proxy command');
 }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={validateTarget,readTarget,createOriginProxy,switchTarget};

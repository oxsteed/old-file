'use strict';

// Logical dual-layout reader. Pure source and read-only file resolution.
// No SQL execution; no baseline authority; no movement of historical files.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const catalog=require('./logicalMigrationCatalog');
const layouts=new WeakSet();
const H=/^[a-f0-9]{64}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function need(ok,code){if(!ok)throw Object.assign(Error('Migration runtime layout refused: '+code),{code});}
function readFile(file){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{need(fs.fstatSync(fd).isFile(),'LAYOUT_FILE_TYPE');return fs.readFileSync(fd);}finally{fs.closeSync(fd);}
}
function list(dir){
 need(path.isAbsolute(dir),'LAYOUT_ABSOLUTE_PATH_REQUIRED');
 const stat=fs.lstatSync(dir);need(stat.isDirectory()&&!stat.isSymbolicLink(),'LAYOUT_DIRECTORY_TYPE');
 return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.name.endsWith('.sql')).map(e=>{
  need(e.isFile()&&!e.isSymbolicLink(),'LAYOUT_FILE_TYPE');const file=path.join(dir,e.name);
  return {filename:e.name,bytes:readFile(file),file};
 });
}
function loadLayout({legacyDir,tailDir=legacyDir,manifestFile}){
 const raw=readFile(manifestFile),historical=catalog.parseHistoricalManifest(raw);
 const names=new Set(historical.map(e=>e.filename));
 const same=legacyDir===tailDir;
 if(!same)need(fs.realpathSync(legacyDir)!==fs.realpathSync(tailDir),'LAYOUT_ALIASED_DIRECTORY');
 const legacy=list(legacyDir),tail=same?[]:list(tailDir);
 if(!same){
  need(legacy.length===catalog.HISTORY_COUNT&&legacy.every(e=>names.has(e.filename)),'LAYOUT_ARCHIVE_SCOPE');
  need(tail.every(e=>!names.has(e.filename)),'LAYOUT_MIXED_HISTORICAL_TAIL');
 }
 const entries=[...legacy,...tail];
 const verified=catalog.fromSqlEntries({sqlEntries:entries,manifestBytes:raw});
 const paths=new Map(entries.map(e=>[e.filename,e.file]));
 const layout={
  kind:same?'frozen-legacy-directory-with-logical-tail':'split-frozen-archive-and-tail',
  historicalCount:catalog.HISTORY_COUNT,cutoffFilename:catalog.CUTOFF,
  historicalManifestSha256:catalog.MANIFEST_SHA256,catalog:verified,
  history:Object.freeze(verified.files.slice(0,catalog.HISTORY_COUNT)),
  tail:Object.freeze(verified.files.slice(catalog.HISTORY_COUNT)),
  readSql(filename){
   const expected=verified.files.find(e=>e.filename===filename);need(expected&&paths.has(filename),'LAYOUT_UNKNOWN_FILE');
   const raw=readFile(paths.get(filename));
   need(raw.length===expected.bytes&&hash(raw)===expected.sha256,'LAYOUT_SQL_CHANGED_AFTER_VERIFY');
   return raw.toString('utf8');
  }
 };
 layouts.add(layout);return Object.freeze(layout);
}
function assertLayout(layout){need(layouts.has(layout),'LAYOUT_UNVERIFIED');return layout;}
module.exports={loadLayout,assertLayout,readFile,hash,H};

'use strict';
// Runtime-distributable source reader: no Git executable, external source,
// environment override or caller path. Exact full historical archive first,
// individually pinned SQL bytes re-read before use.
const path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadLayout}=require('../server/services/migrationRuntimeLayout');
const legacy=require('../server/services/logicalMigrationCatalog');
const root=path.resolve(__dirname,'..');
let layout;
function readHistoricalSource(source,filename,expectedSha256){
 assert.equal(source,legacy.SOURCE);
 if(!layout)layout=loadLayout({legacyDir:path.join(root,'server/migrations'),manifestFile:path.join(root,'docs/migration-consolidation/historical-migration-inventory-1640.json')});
 const e=layout.history.find(x=>x.filename===filename);assert(e);if(expectedSha256!==undefined)assert.equal(e.sha256,expectedSha256);
 const raw=Buffer.from(layout.readSql(filename),'utf8');assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),e.sha256);
 return raw;
}
module.exports={readHistoricalSource};

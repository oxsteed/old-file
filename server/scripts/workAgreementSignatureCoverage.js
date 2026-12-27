#!/usr/bin/env node
'use strict';
const proof=require('../security/workAgreementSignatureCoverage');
if(require.main===module)proof.runOwnerWorkAgreementSignatureCoverage().then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{console.error('Work-agreement signature proof failed or source-disabled');process.exitCode=1;});

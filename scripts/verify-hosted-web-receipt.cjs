'use strict';
// Pure consumer contract for a future locally installed, reviewed pull-only
// controller. This file never pulls, installs, promotes or changes Coolify.
const {REPOSITORY, BRANCH}=require('./verify-web-release.cjs');
const digest=/^sha256:[a-f0-9]{64}$/;
const sha=/^[a-f0-9]{40}$/;
function verifyHostedReceipt({receipt,run,sourceProof,manifest,info}) {
  if (!receipt || !run || !sourceProof || !manifest || !info
    || receipt.kind !== undefined || receipt.image !== 'ghcr.io/oxsteed/old-file-web-private'
    || !sha.test(receipt.gitSha) || receipt.gitSha!==sourceProof.gitSha
    || sourceProof.repository!==REPOSITORY || sourceProof.branch!==BRANCH
    || !/^\d+$/.test(sourceProof.ciRunId) || receipt.ciRunId!==sourceProof.ciRunId
    || receipt.packageVisibility!=='private' || receipt.buildProfile!=='source-only-no-provider-config' || receipt.nativeAppReady!==true
    || run.path!=='.github/workflows/web-image-private.yml' || !['workflow_dispatch','workflow_run'].includes(run.event)
    || run.status!=='completed' || run.conclusion!=='success'
    || run.head_branch!==BRANCH || run.head_sha!==receipt.gitSha
    || run.repository?.full_name!==REPOSITORY || run.head_repository?.full_name!==REPOSITORY
    || String(run.id)!==receipt.runId || String(run.run_attempt)!==receipt.runAttempt
    || receipt.architecture!=='arm64' || !digest.test(receipt.digest) || !digest.test(receipt.configId)
    || manifest.indexDigest!==receipt.digest || !digest.test(manifest.platformDigest)
    || manifest.configDigest!==receipt.configId
    || info.id!==receipt.configId || info.os!=='linux' || info.architecture!=='arm64'
    || info.revision!==receipt.gitSha || !info.repoDigests?.includes(receipt.image+'@'+receipt.digest))
      throw Error('Hosted image receipt, current source, registry and local config must match');
  return {gitSha:receipt.gitSha,digest:receipt.digest,configId:receipt.configId,
    reference:receipt.image+'@'+receipt.digest,runId:receipt.runId,runAttempt:receipt.runAttempt,
    ciRunId:sourceProof.ciRunId,pullVerified:true,productionAuthorized:false};
}
module.exports={verifyHostedReceipt};

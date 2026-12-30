'use strict';
const { ghJson, REPOSITORY, BRANCH, REQUIRED } = require('./verify-web-release.cjs');
const ACTIONS_APP = 15368;
const CI_PATH = '.github/workflows/ci.yml';
const shaPattern = /^[a-f0-9]{40}$/;
function assert(ok, message) { if (!ok) throw Error(message); }
function verifyHostedSource(sha, api = ghJson) {
  assert(shaPattern.test(sha), 'Full source SHA required');
  const get = route => api(['api', 'repos/' + REPOSITORY + '/' + route]);
  const branch = get('branches/' + BRANCH);
  assert(branch.name === BRANCH && branch.protected === true && branch.commit?.sha === sha,
    'Source must be the current protected default head');
  const settings = branch.protection?.required_status_checks;
  assert(Array.isArray(settings?.checks) && settings.checks.length === REQUIRED.length
    && REQUIRED.every(name => settings.checks.filter(c => c.context === name && c.app_id === ACTIONS_APP).length === 1),
    'Protected CI policy does not match the reviewed GitHub Actions checks');
  const data = get('commits/' + sha + '/check-runs?per_page=100');
  assert(Array.isArray(data.check_runs) && data.total_count === data.check_runs.length && data.total_count <= 100,
    'Incomplete CI check listing');
  let runId;
  for (const name of REQUIRED) {
    const latest = data.check_runs.filter(c => c.name === name).sort((a,b) => b.id-a.id)[0];
    assert(latest?.status === 'completed' && latest.conclusion === 'success'
      && latest.head_sha === sha && latest.app?.id === ACTIONS_APP, 'Required exact-source GitHub Actions check is not successful');
    const match = /^https:\/\/github\.com\/oxsteed\/old-file\/actions\/runs\/(\d+)\/job\/(\d+)$/.exec(latest.details_url);
    assert(match && (!runId || runId === match[1]), 'Required checks must belong to one exact CI run');
    runId = match[1];
  }
  const run = get('actions/runs/' + runId);
  assert(String(run.id) === runId && run.path === CI_PATH && run.head_sha === sha
    && run.head_branch === BRANCH && ['push','workflow_dispatch'].includes(run.event)
    && run.status === 'completed' && run.conclusion === 'success'
    && run.repository?.full_name === REPOSITORY && run.head_repository?.full_name === REPOSITORY,
    'Required checks are not from a successful trusted default-branch CI run');
  assert(get('branches/' + BRANCH).commit?.sha === sha, 'Default advanced during verification');
  return { repository: REPOSITORY, branch: BRANCH, gitSha: sha, ciRunId: runId };
}
if (require.main === module) {
  try { console.log(JSON.stringify(verifyHostedSource(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode=1; }
}
module.exports={verifyHostedSource};

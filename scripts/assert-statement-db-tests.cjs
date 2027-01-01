'use strict';

const fs = require('node:fs');
const path = require('node:path');

const REQUIRED = [
  'inactiveAuthRecovery.db.test.js',
  'group9SliceCPlanStops.db.test.js', 'group9SliceDConfirmPickupDeliver.db.test.js', 'group9SliceEExceptionsDispatch.db.test.js', 'group9SliceFDriverTrackingReview.db.test.js', 'group9BatchOStopsNotesWaiting.db.test.js', 'oxsteedLogistics.db.test.js',
  'marketplaceFulfillment.db.test.js', 'marketplacePhysicalReturns.db.test.js', 'affiliateSupplierReturns.db.test.js', 'affiliateSupplierFulfillment.db.test.js', 'checkoutCreditTender.db.test.js', 'bonusTender.db.test.js',
  'supportRoutingPass6.db.test.js', 'auditPass6NativeBookings.db.test.js',
  'supportSlaLifecycle.db.test.js', 'supportCaseSlaJob.db.test.js',
  'oxsteedVerify.db.test.js', 'verifyProducts.db.test.js',
  'metricsRegistrySla.db.test.js', 'slaUpcomingBreaches.db.test.js',
  'guestInquiryAuditPass6.test.js', 'messagingRetryAuditPass6.test.js',
  'verificationResendMountedStrict.db.test.js', 'verificationResendMountedLegacy.db.test.js', 'verificationResendRecoveryRollback.db.test.js', 'usersOtpPurposeCohort.db.test.js',
  'statementJobService.test.js', 'statementJobReclaim.test.js',
  'statementAdmin.db.test.js', 'statementInvestigation.test.js', 'adminGrantLookup.test.js',
  'statementIssuance.test.js', 'statementSettlementIssuance.test.js',
  'statementAmendment.test.js', 'statementSettlement.test.js', 'statementRecovery.test.js',
  'creditLicenceGapFill.db.test.js', 'creditDormancyAuditWindDown.db.test.js', 'creditConsumerProtection.db.test.js', 'customer360GapFill.db.test.js', 'creditLicenceGapFill9to10.db.test.js',
  'customer360EventLog.db.test.js', 'customer360Pagination.db.test.js', 'customer360Health.db.test.js', 'customer360Anomalies.db.test.js', 'customer360Links.db.test.js', 'businessCustomer360.db.test.js', 'customer360Lifecycle.db.test.js', 'customer360Inbox.db.test.js', 'customer360Playbooks.db.test.js', 'customer360Queues.db.test.js', 'customer360Privacy.db.test.js', 'customer360Summaries.db.test.js',
];

function assertRequiredResults(report) {
  for (const file of REQUIRED) {
    const suite = report.testResults.find((result) => path.basename(result.name) === file);
    if (!suite || suite.status !== 'passed' || suite.assertionResults.length < 2) {
      throw new Error(`Required DB suite did not execute successfully: ${file}`);
    }
    const skipped = suite.assertionResults.filter((test) => test.status !== 'passed');
    if (skipped.length) throw new Error(`Required DB suite has skipped/failed tests: ${file}`);
    if (file === 'oxsteedVerify.db.test.js' && !suite.assertionResults.some(test =>
      test.title === 'concurrent distinct tenant request keys consume exactly one live consent receipt' && test.status === 'passed')) {
      throw new Error('Required Verify consent concurrency fixture did not execute');
    }
  }
  return REQUIRED.length;
}

if (require.main === module) {
  const count = assertRequiredResults(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  console.log(`Verified ${count} required statement/admin DB suites with no skipped tests`);
}
module.exports = { REQUIRED, assertRequiredResults };

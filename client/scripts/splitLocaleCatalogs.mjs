import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pickHomepageTranslations, pickAuthTranslations } from './homepageLocaleResources.mjs';
import { compactEnglishShard, constrainFallbackRoots, containsNestedLookup, eligibleFallbackRoots } from './compactEnglishFallback.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const localeDirectory = join(scriptDirectory, '../src/locales');
const outputDirectory = join(localeDirectory, 'generated');
const languages = ['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th'];
// Arabic needs more than three shards after the Media recovery translations.
// Keep the per-shard transfer cap while allowing a bounded number of shards
// as catalogs grow.
const maxShardBytes = 528 * 1024;
const minimumShardCount = 3;
const maxAllowedShards = 6;

// This allowlist is deliberately narrower than the admin* prefix. The
// public app also embeds logistics, quote, visibility and moderation tools.
// Keep their labels and shared support namespaces in the regular shards.
const adminOnly = new Set([
  'adminProviderHealth', 'adminPaymentsList', 'adminJobDetail', 'adminUsers',
  'adminTemplates', 'adminReports', 'adminEnforcement', 'adminLicenses',
  'adminConsultingSessionDetail', 'adminConsultingScheduler', 'adminConsultingSessions',
  'adminLegalAcceptances', 'adminNavGroups', 'adminVisitors', 'adminOperations',
  'adminDisputes', 'adminDisputeResolve', 'adminSupportMetrics', 'adminSupportSla',
  'adminSupportPerformance', 'adminSupportAgents', 'adminCcpaRequests',
  'adminConsultingDashboard', 'adminLearnProductLinks', 'adminLearnAi',
  'adminUserDetail', 'adminSupportSettings', 'adminSupportOnboarding',
  'adminLegalAcceptancesPage', 'adminContentRemovals', 'adminBusinessDetail',
  'adminSupportEscalation', 'adminCorporateAssignments', 'adminBusinessLaunchDetail',
  'adminSessionAllowlist', 'adminBusinessReviews', 'adminDiditStalled',
  'adminAdminAccounts', 'adminSupportAuditLog', 'adminConsultingPayments',
  'adminLegalAuditLog', 'adminFranchiseRoyaltyFailures', 'adminReconciliation',
  'adminIncidents', 'adminOpsActions', 'adminBusiness360', 'adminCustomer360',
  'adminSettingsChanges', 'adminOrderDetail', 'adminMoneyApprovals', 'adminOrderFilters',
  'adminOrderTable', 'adminRevenueChart', 'adminLearnAssessments', 'adminLearnCohorts',
  'adminLearnCorrectionsPage', 'adminLearnSubmissions', 'adminSupportAgentChat',
  'adminSupportAgentDashboard', 'adminSupportCSAT', 'adminSupportQA', 'adminSupportShifts',
  'adminSupportTeam', 'adminSupportTemplates', 'adminCountryAccess', 'adminMarketZipCodes',
  'adminPlannedNeeds', 'adminSkillsManager', 'adminToolRentalModeration', 'adminOrgChart',
  'adminBusinessModeration', 'adminComplianceMetricsPage', 'adminSupportKnowledgeBase',
  'adminMoneyDisputes', 'adminChargebacks', 'adminFoodOrderDetail', 'adminOperationalNotices',
  'adminRestaurantSupport', 'adminRestaurantSupportCase', 'adminRestaurants',
  'adminRestaurantDetail', 'adminRestaurantMediaFlags', 'adminFraudSignals',
  'adminWebhookReceipts', 'adminWalletIntegrity', 'adminBusinessAudit',
  'adminRestaurantAnalytics', 'adminCcpaErasureReview', 'adminGrowthErasureParked',
  'adminLearnMentors', 'adminSupportCallbacks', 'adminQueueOversight',
  'adminServiceAccountCredentials', 'adminOpsIntegrations',
]);

await mkdir(outputDirectory, { recursive: true });

let englishCatalog;
let compactRoots;
let englishShardCount;
let nestingPresent = false;

for (const language of languages) {
  const catalog = JSON.parse(
    await readFile(join(localeDirectory, `${language}.json`), 'utf8'),
  );
  const homepagePath = join(outputDirectory, `home-${language}.json`);
  const homepageTmp = `${homepagePath}.${process.pid}.tmp`;
  const homepageCommon = JSON.parse(await readFile(join(localeDirectory, '../i18n/locales', language, 'common.json'), 'utf8'));
  await writeFile(homepageTmp, `${JSON.stringify(pickHomepageTranslations(catalog, homepageCommon))}\n`);
  await rename(homepageTmp, homepagePath);
  const authPath = join(outputDirectory, `auth-${language}.json`);
  const authTmp = `${authPath}.${process.pid}.tmp`;
  await writeFile(authTmp, `${JSON.stringify(pickAuthTranslations(catalog, homepageCommon))}\n`);
  await rename(authTmp, authPath);
  nestingPresent ||= containsNestedLookup(catalog);
  if (language === 'en') {
    englishCatalog = catalog;
    compactRoots = eligibleFallbackRoots(catalog);
  } else {
    constrainFallbackRoots(compactRoots, englishCatalog, catalog);
  }
  // Namespaced resources remain full, but a nested translation there can
  // refer to a legacy English key. Disable compaction if that appears.
  for (const namespace of ['common', 'translator', 'credit', 'attention', 'statements']) {
    const namespacePath = join(localeDirectory, '../i18n/locales', language, `${namespace}.json`);
    let namespaceCatalog;
    try { namespaceCatalog = JSON.parse(await readFile(namespacePath, 'utf8')); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; nestingPresent = true; }
    if (namespaceCatalog) nestingPresent ||= containsNestedLookup(namespaceCatalog);
  }
  // Preserve the shard numbering used by the existing loaders. Partition
  // after balancing to avoid stale numbered files when a catalog shrinks.
  const entries = Object.entries(catalog);
  const sizedEntries = entries
    .map(([key, value]) => ({
      key,
      value,
      size: Buffer.byteLength(JSON.stringify({ [key]: value })) - 2,
    }))
    .sort((left, right) => right.size - left.size);
  const totalBytes = sizedEntries.reduce((sum, entry) => sum + entry.size, 0);

  const createShards = (count) => {
    const shards = Array.from({ length: count }, () => []);
    const shardSizes = Array.from({ length: count }, () => 0);
    const assignments = new Map();

    for (const { key, size } of sizedEntries) {
      const shardIndex = shardSizes.indexOf(Math.min(...shardSizes));
      assignments.set(key, shardIndex);
      shardSizes[shardIndex] += size;
    }

    // Restore the source catalog order so generated files remain stable and
    // diffs stay readable even when the balancing algorithm changes.
    for (const [key, value] of entries) {
      shards[assignments.get(key)].push([key, value]);
    }

    return {
      shards,
      // Include JSON punctuation and the trailing newline in the safety
      // check. Measure the shards as they are actually written: admin-only
      // namespaces ship in the separate admin file, so counting them here
      // would reject splits whose emitted files are all within the cap.
      actualSizes: shards.map((shard) => Buffer.byteLength(`${JSON.stringify(Object.fromEntries(shard.filter(([key]) => !adminOnly.has(key))))}\n`)),
    };
  };

  let shardCount = Math.max(minimumShardCount, Math.ceil(totalBytes / maxShardBytes));
  let split = createShards(shardCount);
  while (Math.max(...split.actualSizes) > maxShardBytes) {
    shardCount += 1;
    if (shardCount > maxAllowedShards) {
      throw new Error(
        `${language} locale requires more than ${maxAllowedShards} shards `
        + `(total ${totalBytes} bytes; largest ${Math.max(...split.actualSizes)} bytes).`,
      );
    }
    split = createShards(shardCount);
  }

  const { shards } = split;
  if (language === 'en') englishShardCount = shards.length;
  const admin = entries.filter(([key]) => adminOnly.has(key));
  const adminPath = join(outputDirectory, `${language}-admin.json`);
  const adminTmp = `${adminPath}.${process.pid}.tmp`;
  await writeFile(adminTmp, `${JSON.stringify(Object.fromEntries(admin))}\n`);
  await rename(adminTmp, adminPath);

  await Promise.all(shards.map(async (shard, index) => {
    const outputPath = join(outputDirectory, `${language}-${index}.json`);
    const temporaryPath = `${outputPath}.${process.pid}.tmp`;
    const shared = shard.filter(([key]) => !adminOnly.has(key));
    await writeFile(temporaryPath, `${JSON.stringify(Object.fromEntries(shared))}\n`);
    await rename(temporaryPath, outputPath);
  }));
}

// Reuse the exact English shard order so existing full English recovery
// remains unchanged and the compact entry is capped by the same shard size.
if (nestingPresent) compactRoots.clear();
for (let index = 0; index < englishShardCount; index += 1) {
  const original = JSON.parse(await readFile(join(outputDirectory, `en-${index}.json`), 'utf8'));
  const compact = compactEnglishShard(original, compactRoots);
  const outputPath = join(outputDirectory, `en-fallback-${index}.json`);
  const temporaryPath = `${outputPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(compact)}\n`);
  await rename(temporaryPath, outputPath);
}

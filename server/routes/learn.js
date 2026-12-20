/**
 * routes/learn.js — Learn Mode API
 * Mounted at /api/learn and /api/admin/learn
 */

const express  = require('express');
const rateLimit = require('express-rate-limit');
const router   = express.Router();
const { authenticate, optionalAuth } = require('../middleware/auth');
const { requireAdmin, requirePermission }  = require('../middleware/adminAuth');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const accessFlags = require('../services/access/flags');
const { requireAnyCapability } = require('../middleware/requireAccess');

const requireLearnAuthorAccess = requireAnyCapability([
  {
    capability: 'helper.offer_services',
    modeFn: accessFlags.helperEnforcement,
    legacyAllowedFn: (req) => ['helper', 'helper_pro', 'broker'].includes(req.user?.role) || req.user?.is_helper === true,
  },
  {
    capability: 'consultant.accept_paying_clients',
    modeFn: accessFlags.consultantEnforcement,
    legacyAllowedFn: (req) => req.user?.role === 'consultant',
  },
]);

// Click tracking is a public, anonymous endpoint — give it its own tight
// bucket (60 requests per minute per IP) instead of the shared general pool.
// Route-local Redis store option, mirroring server/routes/qrPayments.js.
// Falls back to in-memory when Redis is unavailable.
const redisClient = require('../utils/redis');
let RedisStore = null;
if (redisClient) {
  try {
    RedisStore = require('rate-limit-redis').default;
  } catch { /* in-memory fallback */ }
}
function createTrackStoreOption(prefix) {
  if (redisClient && RedisStore) {
    return { store: new RedisStore({ sendCommand: (...args) => redisClient.call(...args), prefix }) };
  }
  return {};
}
const marketplaceTrackLimiter = rateLimit({
  ...createTrackStoreOption('rl:learn_track:'),
  windowMs: 60 * 1000, // 1 minute
  max: 60,
  keyGenerator: (req) => req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', retryAfter: '1 minute' },
});

const {
  getGuides,
  getGuideStats,
  recordView,
  getCompletions,
  recordCompletion,
  submitGuide,
  getMySubmissions,
  submitGuideVideo,
  toggleVideoVote,
  flagVideo,
  adminListVideoFlags,
  adminDismissVideoFlag,
  adminMoveVideoFlag,
  adminDeleteVideoFlag,
  getBadges,
  listPrograms,
  enrollInProgram,
  listMyEnrollments,
  trackMarketplaceClick,
  adminListSubmissions,
  adminGetSubmission,
  adminReviewSubmission,
  adminListVideoSubmissions,
  adminApproveVideoSubmission,
  adminBlockVideoSubmission,
  // Admin guide catalog CRUD
  adminListGuides,
  adminCreateGuide,
  adminUpdateGuide,
  adminDeleteGuide,
  adminTagGuide,
  // D-1294 (17): per-guide human translations, admin-maintained
  adminListGuideTranslations,
  adminGuideTranslationCoverage,
  adminUpsertGuideTranslation,
  adminDeleteGuideTranslation,
  // Phase 2: AI tagging review queue
  adminListAiSuggestions,
  adminApproveSuggestion,
  adminRejectSuggestion,
  adminMarketplaceStats,
  // Product link overrides
  getProductLinks,
  adminListProductLinks,
  adminCreateProductLink,
  adminUpdateProductLink,
  adminDeleteProductLink,
} = require('../controllers/learnController');

// Group 16 Slice 8a (801-805): Start learning — learner goals, path,
// baseline, prerequisites, preferred-language content.
const {
  getLearnerState,
  getLearnerProgress,
  listLearnerGoals,
  createLearnerGoal,
  selectLearnerGoal,
  archiveLearnerGoal,
  getBaseline,
  upsertBaseline,
  deleteBaseline,
  getSkillVocabulary,
  getLearnerGuide,
  listGuidePrerequisites,
  addGuidePrerequisite,
  deleteGuidePrerequisite,
  // D-1300 (23): the learner's languages list
  getLearnerLanguages,
  putLearnerLanguages,
  // D-1302 (25): curated skill-goal mapping, admin-maintained
  adminListSkillGoalMappings,
  adminUpsertSkillGoalMapping,
  adminDeleteSkillGoalMapping,
} = require('../controllers/learnerController');

// Group 16 Slice 8b (806-810): Complete training — practice task
// submissions, revision requests, completion receipts, reminder settings.
const {
  createPracticeSubmission,
  listPracticeSubmissions,
  getPracticeSubmission,
  requestPracticeRevision,
  listPracticeRevisionRequests,
  withdrawPracticeRevisionRequest,
  submitPracticeRevision,
  getCompletionReceipt,
  listCompletionReceipts,
  getReminderSettings,
  putReminderSettings,
  // D-1303 (26): one file attachment per submission + moderation queue
  getPracticeAttachment,
  getPracticeAttachmentForMentor,
  adminListPracticeAttachments,
  adminReviewPracticeAttachment,
  adminGetPracticeAttachment,
} = require('../controllers/learnerTrainingController');

// Group 16 Slice 8c (811-815): Get mentoring — mentor profiles and
// matching, consent, sessions, feedback, reassignment.
const {
  putMyMentorProfile,
  getMyMentorProfile,
  listMentors,
  getSuggestedMentors,
  getMentor,
  getConsentPreview,
  getConsent,
  grantConsent,
  revokeConsent,
  getSharedLearner,
  createMatch,
  listMyMatches,
  listMatchesAsMentor,
  bookSession,
  listMatchSessions,
  completeSession,
  cancelSession,
  createFeedback,
  listFeedbackInbox,
  listSentFeedback,
  reassignMatch,
  // D-1301 (24): admin mentor approval
  adminListMentorProfiles,
  adminReviewMentorProfile,
} = require('../controllers/learnerMentoringController');

// Group 16 Slice 8d (816-820): Assess skills — assessment rubric,
// evidence review, assessor decision, feedback appeal, assessment
// history.
const {
  createRubric,
  updateRubric,
  deleteRubric,
  listRubricsAdmin,
  listRubrics,
  getRubricBySkill,
  requestAssessment,
  listMyAssessments,
  listAssessmentsAsAssessor,
  getAssessment,
  getAssessmentEvidence,
  recordDecision,
  declineAssessment,
  withdrawAssessment,
  reRequestAssessment,
  createAppeal,
  listAppeals,
  decideAppeal,
} = require('../controllers/learnerAssessmentController');

// Group 16 Slice 8e (821-825): Record experience — verified skill
// record, work sample library, private draft portfolio, selective
// sharing, expiring portfolio link.
const {
  getVerifiedSkills,
  listWorkSamples,
  createWorkSample,
  deleteWorkSample,
  getPortfolio,
  createPortfolio,
  updatePortfolio,
  withdrawPortfolio,
  listPortfolioItems,
  addPortfolioItem,
  deletePortfolioItem,
  listShares,
  createShare,
  revokeShare,
  listSharedPortfolios,
  getSharedPortfolio,
  listLinks,
  createLink,
  revokeLink,
  getPublicPortfolio,
} = require('../controllers/learnerPortfolioController');

// Group 16 Slice 8f (826-830): Find opportunities — readiness match,
// location filters, prerequisite gap display, opportunity shortlist,
// apply-later reminders.
const {
  listOpportunities,
  getOpportunity,
  getOpportunityFilters,
  putOpportunityFilters,
  listShortlist,
  addShortlist,
  removeShortlist,
  listReminders,
  createReminder,
  doneReminder,
  dismissReminder,
} = require('../controllers/learnerOpportunityController');

// Group 16 Slice 8h (836-840): Transition to work — application
// handoff, verified progress transfer, missing evidence checklist,
// application result link, first assignment support.
const {
  createHandoff,
  listHandoffs,
  getHandoff,
  retransferHandoff,
  getEvidenceChecklist,
  createResultLink,
  listResultLinks,
  revokeResultLink,
  getPublicApplicationResult,
  createFirstAssignment,
  getFirstAssignment,
  addFirstAssignmentItem,
  doneFirstAssignmentItem,
  undoneFirstAssignmentItem,
  deleteFirstAssignmentItem,
  requestMentorCheckin,
  completeMentorCheckin,
  listMentorCheckins,
  confirmMentorCheckin,
  completeFirstAssignment,
} = require('../controllers/learnerTransitionController');

// Group 16 Slice 8i (841-845): Run cohorts — cohort enrollment,
// attendance tracker, group schedule, cohort announcement feed,
// completion roster.
const {
  listCohorts,
  listMyCohorts,
  enrollInCohort,
  withdrawFromCohort,
  listCohortSessions,
  listMyAttendance,
  listCohortAnnouncements,
  getMyRosterRow,
  listCohortsAdmin,
  createCohort,
  closeCohort,
  reopenCohort,
  listCohortEnrollments,
  createSession,
  listSessionsAdmin,
  completeSession: completeCohortSession,
  cancelSession: cancelCohortSession,
  markAttendance,
  listSessionAttendance,
  createAnnouncement,
  listAnnouncementsAdmin,
  deleteAnnouncement,
  getRoster,
} = require('../controllers/learnerCohortController');

// Group 16 Slice 8j (846-850): Close access — learner data download,
// training record correction, program exit plan.
const {
  downloadLearnerData,
  requestCorrection,
  listMyCorrections,
  withdrawCorrection,
  listCorrectionsAdmin,
  decideCorrection,
  requestProgramExit,
  listMyExits,
  getExit,
} = require('../controllers/learnerCloseAccessController');

// Group 16 Slice 8g (831-835): Plan growth — growth goals, Pulse
// Score explanation, learning milestone dashboard, equipment goal
// tracker, business readiness plan.
const {
  listGrowthGoals,
  createGrowthGoal,
  archiveGrowthGoal,
  getPulseExplanation,
  listMilestones,
  listEquipmentGoals,
  createEquipmentGoal,
  updateEquipmentGoal,
  archiveEquipmentGoal,
  getBusinessPlan,
  createBusinessPlan,
  updateBusinessPlan,
  archiveBusinessPlan,
  createBusinessPlanStep,
  updateBusinessPlanStep,
  deleteBusinessPlanStep,
} = require('../controllers/learnerGrowthController');

// ── Public routes (no auth) ────────────────────────────────────
// optionalAuth lets signed-in users see their own votes on each video.
router.get('/guides',                optionalAuth, getGuides);
router.get('/stats',                 getGuideStats);
router.post('/views',                optionalAuth, recordView); // auth optional — req.user may be null
router.post('/track',                marketplaceTrackLimiter, trackMarketplaceClick);
// Expiring portfolio link (Group 16 Slice 8e, 825): a token is the
// only credential; expired, revoked, unknown, or draft-portfolio
// links read as the same 404 as a missing link.
router.get('/portfolio/:token',      getPublicPortfolio);
// Application result link (Group 16 Slice 8h, 839): a token is the
// only credential; expired, revoked, or unknown tokens read as the
// same 404 as a missing link. The read shows the live stage, never
// the learner's identity.
router.get('/application-result/:token', getPublicApplicationResult);
// Product link overrides — fetched by the iOS app on every refresh.
// Returns active rows only; fails open (empty array) if table absent.
router.get('/product-links',         getProductLinks);

// Community video submissions — tighter bucket: 20 per hour per account.
// Videos go live automatically after 24h unless an admin blocks them, so
// spam here has a direct path to the public guide page.
const videoSubmitLimiter = rateLimit({
  ...createTrackStoreOption('rl:learn_video_submit:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', retryAfter: '1 hour' },
});

// ── Workforce programs (PR #804 G-24) ────────────────────────────
// A program is a bundle of one guide category; enrollment is the record
// the join_workforce intent links to. Listing is public; enrolling and
// reading my enrollments need an account. Guide submission stays gated
// on helper/consultant capabilities; enrollment grants no authority.
router.get('/programs',              optionalAuth, listPrograms);
router.post('/programs/:slug/enroll', authenticate, enrollInProgram);
router.get('/enrollments/mine',      authenticate, listMyEnrollments);

// ── Authenticated user routes ──────────────────────────────────
router.get('/completions',           authenticate, getCompletions);
router.post('/completions',          authenticate, recordCompletion);
router.get('/badges',                authenticate, getBadges);

// ── Start learning (Group 16 Slice 8a, 801-805) ───────────────────────
// Learner goals, personalized path, skill baseline, prerequisites, and
// preferred-language content. All owner-scoped; no money moves here.
router.get('/learner/state',                 authenticate, getLearnerState);
router.get('/learner/progress',              authenticate, getLearnerProgress);
// D-1300 (23): the learner's languages list (primary + extras).
router.get('/learner/languages',             authenticate, getLearnerLanguages);
router.put('/learner/languages',             authenticate, putLearnerLanguages);

// ── Complete training (Group 16 Slice 8b, 806-810) ─────────────────────
// Practice submissions, revision requests, completion receipts, and
// reminder settings. All owner-scoped; no money moves here.
router.post('/learner/practice',             authenticate, upload.learnAttachment, validateFileUpload, createPracticeSubmission);
router.get('/learner/practice',              authenticate, listPracticeSubmissions);
router.get('/learner/practice/:id',          authenticate, getPracticeSubmission);
router.get('/learner/practice/:id/attachment', authenticate, getPracticeAttachment);
router.post('/learner/practice/:id/revision-requests', authenticate, requestPracticeRevision);
router.get('/learner/practice/:id/revision-requests',  authenticate, listPracticeRevisionRequests);
router.post('/learner/practice/:id/revisions',         authenticate, upload.learnAttachment, validateFileUpload, submitPracticeRevision);
router.post('/learner/practice/revision-requests/:requestId/withdraw', authenticate, withdrawPracticeRevisionRequest);
router.get('/learner/receipts',                   authenticate, listCompletionReceipts);
router.get('/learner/receipts/:guideId',          authenticate, getCompletionReceipt);
router.get('/learner/reminders',                  authenticate, getReminderSettings);
router.put('/learner/reminders',                  authenticate, putReminderSettings);

// ── Get mentoring (Group 16 Slice 8c, 811-815) ────────────────────────
// Mentor profiles and matching, consent, sessions, feedback, and
// reassignment. All owner-scoped; a mentor reads a learner's data only
// through a granted consent. No money moves here. Static segments
// (suggested, profile/mine) precede :mentorId so they are never read
// as an id.
router.get('/learner/mentors/suggested',    authenticate, getSuggestedMentors);
router.get('/learner/mentors/profile/mine', authenticate, getMyMentorProfile);
router.put('/learner/mentors/profile',      authenticate, putMyMentorProfile);
router.get('/learner/mentors',              authenticate, listMentors);
router.get('/learner/mentors/learners/:learnerId/practice/:submissionId/attachment', authenticate, getPracticeAttachmentForMentor);
router.get('/learner/mentors/learners/:learnerId/shared', authenticate, getSharedLearner);
router.get('/learner/mentors/matches',                 authenticate, listMyMatches);
router.get('/learner/mentors/matches/as-mentor',       authenticate, listMatchesAsMentor);
router.get('/learner/mentors/feedback',                authenticate, listFeedbackInbox);
router.get('/learner/mentors/feedback/sent',           authenticate, listSentFeedback);
router.post('/learner/mentors/feedback',               authenticate, createFeedback);
router.get('/learner/mentors/matches/:matchId/sessions', authenticate, listMatchSessions);
router.post('/learner/mentors/matches/:matchId/sessions', authenticate, bookSession);
router.post('/learner/mentors/matches/:matchId/reassign', authenticate, reassignMatch);
router.post('/learner/mentors/sessions/:sessionId/complete', authenticate, completeSession);
router.post('/learner/mentors/sessions/:sessionId/cancel',   authenticate, cancelSession);
router.post('/learner/mentors/:mentorId/matches',           authenticate, createMatch);
router.get('/learner/mentors/:mentorId/consent/preview',   authenticate, getConsentPreview);
router.get('/learner/mentors/:mentorId/consent',           authenticate, getConsent);
router.post('/learner/mentors/:mentorId/consent',          authenticate, grantConsent);
router.post('/learner/mentors/:mentorId/consent/revoke',   authenticate, revokeConsent);
router.get('/learner/mentors/:mentorId',    authenticate, getMentor);

// ── Assess skills (Group 16 Slice 8d, 816-820) ────────────────────────
// Assessment rubric, evidence review, assessor decision, feedback
// appeal, and assessment history. All owner-scoped; the assessor is a
// matched mentor and reads evidence only through a granted consent.
// No money moves here. Static segments (rubrics, as-assessor) precede
// :id so they are never read as an id.
router.get('/learner/assessments/rubrics',            authenticate, listRubrics);
router.get('/learner/assessments/rubrics/:skillName', authenticate, getRubricBySkill);
router.get('/learner/assessments/as-assessor',        authenticate, listAssessmentsAsAssessor);
router.post('/learner/assessments',                   authenticate, requestAssessment);
router.get('/learner/assessments',                    authenticate, listMyAssessments);
router.get('/learner/assessments/:id',                authenticate, getAssessment);
router.get('/learner/assessments/:id/evidence',       authenticate, getAssessmentEvidence);
router.post('/learner/assessments/:id/decisions',     authenticate, recordDecision);
router.post('/learner/assessments/:id/decline',       authenticate, declineAssessment);
router.post('/learner/assessments/:id/withdraw',      authenticate, withdrawAssessment);
router.post('/learner/assessments/:id/re-request',   authenticate, reRequestAssessment);
router.post('/learner/assessments/:id/appeals',       authenticate, createAppeal);

// ── Record experience (Group 16 Slice 8e, 821-825) ────────────────────
// Verified skill record, work sample library, private draft
// portfolio, selective sharing, and expiring portfolio link. All
// owner-scoped; a draft portfolio is never visible to anyone but the
// owner. Static segments (shared, records) precede :portfolioId /
// :id so they are never read as an id. No money moves here.
router.get('/learner/records/verified-skills',        authenticate, getVerifiedSkills);
router.get('/learner/work-samples',                   authenticate, listWorkSamples);
router.post('/learner/work-samples',                  authenticate, createWorkSample);
router.delete('/learner/work-samples/:id',            authenticate, deleteWorkSample);
router.get('/learner/portfolio',                      authenticate, getPortfolio);
router.post('/learner/portfolio',                     authenticate, createPortfolio);
router.patch('/learner/portfolio',                    authenticate, updatePortfolio);
router.post('/learner/portfolio/withdraw',            authenticate, withdrawPortfolio);
router.get('/learner/portfolio/items',               authenticate, listPortfolioItems);
router.post('/learner/portfolio/items',              authenticate, addPortfolioItem);
router.delete('/learner/portfolio/items/:id',        authenticate, deletePortfolioItem);
router.get('/learner/portfolio/shares',              authenticate, listShares);
router.post('/learner/portfolio/shares',             authenticate, createShare);
router.post('/learner/portfolio/shares/:id/revoke',  authenticate, revokeShare);
router.get('/learner/portfolios/shared',             authenticate, listSharedPortfolios);
router.get('/learner/portfolios/shared/:portfolioId', authenticate, getSharedPortfolio);
router.get('/learner/portfolio/links',               authenticate, listLinks);
router.post('/learner/portfolio/links',              authenticate, createLink);
router.post('/learner/portfolio/links/:id/revoke',   authenticate, revokeLink);

// ── Find opportunities (Group 16 Slice 8f, 826-830) ───────────────────
// Readiness match, location filters, prerequisite gap display,
// opportunity shortlist, and apply-later reminders. All
// owner-scoped; the match and gaps derive live from stored learner
// facts. Static segments (filters, shortlist, reminders) precede
// :id so they are never read as an id. No money moves here, and
// reminders are in-app records only — nothing is sent anywhere.
// G16-B23: the matched list walks and scores the public listing, so
// it carries its own per-account bucket (300/hour: paging and
// reloads stay comfortable, scripted hammering does not).
const opportunitiesLimiter = rateLimit({
  ...createTrackStoreOption('rl:learn_opportunities:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 300,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', retryAfter: '1 hour' },
});
router.get('/learner/opportunities',                 authenticate, opportunitiesLimiter, listOpportunities);
router.get('/learner/opportunity-filters',           authenticate, getOpportunityFilters);
router.put('/learner/opportunity-filters',           authenticate, putOpportunityFilters);
router.get('/learner/opportunity-shortlist',         authenticate, listShortlist);
router.post('/learner/opportunity-shortlist',        authenticate, addShortlist);
router.delete('/learner/opportunity-shortlist/:openingId', authenticate, removeShortlist);
router.get('/learner/opportunity-reminders',         authenticate, listReminders);
router.post('/learner/opportunity-reminders',        authenticate, createReminder);
router.post('/learner/opportunity-reminders/:id/done',    authenticate, doneReminder);
router.post('/learner/opportunity-reminders/:id/dismiss', authenticate, dismissReminder);
router.get('/learner/opportunities/:id',             authenticate, getOpportunity);

// ── Plan growth (Group 16 Slice 8g, 831-835) ────────────────────────
// Growth goals, Pulse Score explanation, learning milestone
// dashboard, equipment goal tracker, and business readiness plan.
// All owner-scoped; progress, milestones, and readiness checks
// derive live from stored learner facts. Static segments (goals,
// pulse-score, milestones, equipment-goals, business-plan) precede
// :id so they are never read as an id. No money moves here:
// equipment amounts are learner-entered numbers only, and nothing
// is sent anywhere.
router.get('/learner/growth/goals',              authenticate, listGrowthGoals);
router.post('/learner/growth/goals',             authenticate, createGrowthGoal);
router.post('/learner/growth/goals/:id/archive', authenticate, archiveGrowthGoal);
router.get('/learner/growth/pulse-score',        authenticate, getPulseExplanation);
router.get('/learner/growth/milestones',         authenticate, listMilestones);
router.get('/learner/growth/equipment-goals',    authenticate, listEquipmentGoals);
router.post('/learner/growth/equipment-goals',   authenticate, createEquipmentGoal);
router.patch('/learner/growth/equipment-goals/:id',         authenticate, updateEquipmentGoal);
router.post('/learner/growth/equipment-goals/:id/archive',  authenticate, archiveEquipmentGoal);
router.get('/learner/growth/business-plan',      authenticate, getBusinessPlan);
router.post('/learner/growth/business-plan',     authenticate, createBusinessPlan);
router.patch('/learner/growth/business-plan',    authenticate, updateBusinessPlan);
router.post('/learner/growth/business-plan/archive', authenticate, archiveBusinessPlan);
router.post('/learner/growth/business-plan/steps',          authenticate, createBusinessPlanStep);
router.patch('/learner/growth/business-plan/steps/:stepId', authenticate, updateBusinessPlanStep);
router.delete('/learner/growth/business-plan/steps/:stepId', authenticate, deleteBusinessPlanStep);

// ── Transition to work (Group 16 Slice 8h, 836-840) ─────────────────
// Application handoff, verified progress transfer, missing evidence
// checklist, application result link, and first assignment support.
// All owner-scoped; an id that belongs to someone else (or does not
// exist) is the same 404 as a missing one. Static segments
// (applications, first-assignments) precede :id so they are never
// read as an id. No money moves here: applying, transferring
// progress, and first-assignment support are free, and nothing is
// sent anywhere.
router.post('/learner/applications',                          authenticate, createHandoff);
router.get('/learner/applications',                           authenticate, listHandoffs);
router.get('/learner/applications/:id',                       authenticate, getHandoff);
router.post('/learner/applications/:id/retransfer',           authenticate, retransferHandoff);
router.get('/learner/opportunities/:id/evidence-checklist',   authenticate, getEvidenceChecklist);
router.post('/learner/applications/:id/result-link',          authenticate, createResultLink);
router.get('/learner/applications/:id/result-links',          authenticate, listResultLinks);
router.post('/learner/applications/:id/result-links/:linkId/revoke', authenticate, revokeResultLink);
router.post('/learner/applications/:id/first-assignment',     authenticate, createFirstAssignment);
router.get('/learner/applications/:id/first-assignment',      authenticate, getFirstAssignment);
router.post('/learner/first-assignments/:id/items',                     authenticate, addFirstAssignmentItem);
router.post('/learner/first-assignments/:id/items/:itemId/done',       authenticate, doneFirstAssignmentItem);
router.post('/learner/first-assignments/:id/items/:itemId/undone',     authenticate, undoneFirstAssignmentItem);
router.delete('/learner/first-assignments/:id/items/:itemId',          authenticate, deleteFirstAssignmentItem);
router.post('/learner/first-assignments/:id/mentor-checkin',           authenticate, requestMentorCheckin);
router.post('/learner/first-assignments/:id/mentor-checkin/complete',  authenticate, completeMentorCheckin);
// D-1298 (21): the mentor's check-in surface — list requested check-ins
// and confirm one. The learner's complete endpoint above now refuses:
// only the mentor confirms.
router.get('/learner/mentor/checkins',               authenticate, listMentorCheckins);
router.post('/learner/mentor/checkins/:id/confirm',  authenticate, confirmMentorCheckin);
router.post('/learner/first-assignments/:id/complete',                 authenticate, completeFirstAssignment);

// ── Run cohorts (Group 16 Slice 8i, 841-845) ────────────────────────
// Cohort enrollment, attendance tracker, group schedule, cohort
// announcement feed, and completion roster. All owner-scoped; a
// cohort the caller is not enrolled in reads as the same 404 as a
// missing one, and withdrawing removes access immediately. Static
// segment (mine) precedes :cohortId so it is never read as an id.
// No money moves here: enrollment, attendance, scheduling,
// announcements, and the roster are free, and nothing is sent
// anywhere.
router.get('/learner/cohorts',                        authenticate, listCohorts);
router.get('/learner/cohorts/mine',                   authenticate, listMyCohorts);
router.post('/learner/cohorts/:cohortId/enroll',      authenticate, enrollInCohort);
router.post('/learner/cohorts/:cohortId/withdraw',    authenticate, withdrawFromCohort);
router.get('/learner/cohorts/:cohortId/sessions',     authenticate, listCohortSessions);
router.get('/learner/cohorts/:cohortId/announcements', authenticate, listCohortAnnouncements);
router.get('/learner/cohorts/:cohortId/attendance/mine', authenticate, listMyAttendance);
router.get('/learner/cohorts/:cohortId/roster/mine',  authenticate, getMyRosterRow);
// ── Close access (Group 16 Slice 8j, 846-850) ───────────────────────
// Learner data download, training record correction, and program
// exit plan. All owner-scoped; a correction or exit that belongs to
// someone else (or does not exist) reads as the same 404 as a
// missing one. No money moves here: downloads, corrections, and
// exits are free, and nothing is sent anywhere.
// The download fans out across the learner's whole record, so it
// carries its own tight bucket: 10 per hour per account.
const dataDownloadLimiter = rateLimit({
  ...createTrackStoreOption('rl:learn_data_download:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', retryAfter: '1 hour' },
});
router.get('/learner/data/download', authenticate, dataDownloadLimiter, downloadLearnerData);
router.post('/learner/training-corrections',          authenticate, requestCorrection);
router.get('/learner/training-corrections',           authenticate, listMyCorrections);
router.post('/learner/training-corrections/:id/withdraw', authenticate, withdrawCorrection);
router.post('/programs/:slug/exit',                authenticate, requestProgramExit);
router.get('/learner/program-exits',                  authenticate, listMyExits);
router.get('/learner/program-exits/:id',              authenticate, getExit);

router.get('/learner/goals',                 authenticate, listLearnerGoals);
router.post('/learner/goals',                authenticate, createLearnerGoal);
router.post('/learner/goals/:id/select',     authenticate, selectLearnerGoal);
router.post('/learner/goals/:id/archive',    authenticate, archiveLearnerGoal);
router.get('/learner/baseline',              authenticate, getBaseline);
router.put('/learner/baseline',              authenticate, upsertBaseline);
router.delete('/learner/baseline/:skillName', authenticate, deleteBaseline);
router.get('/learner/skills',                authenticate, getSkillVocabulary);
router.get('/learner/guides/:id',            authenticate, getLearnerGuide);
router.post('/guides/submit',        authenticate, requireLearnAuthorAccess, submitGuide);
router.post('/submissions',          authenticate, requireLearnAuthorAccess, submitGuide);
router.get('/submissions/mine',      authenticate, getMySubmissions);
// Community video for an existing guide — 24h auto-publish unless blocked.
router.post('/guides/:id/videos',    authenticate, videoSubmitLimiter, submitGuideVideo);
// Video votes and flags — tighter buckets per account.
const videoVoteLimiter = rateLimit({
  ...createTrackStoreOption('rl:learn_video_vote:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 100,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', retryAfter: '1 hour' },
});
const videoFlagLimiter = rateLimit({
  ...createTrackStoreOption('rl:learn_video_flag:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.', retryAfter: '1 hour' },
});
router.post('/videos/:videoId/vote',  authenticate, videoVoteLimiter, toggleVideoVote);
router.post('/videos/:videoId/flags', authenticate, videoFlagLimiter, flagVideo);

// ── Admin routes ───────────────────────────────────────────────
router.get('/admin/submissions',         authenticate, requireAdmin, requirePermission('moderate_content'), adminListSubmissions);
router.get('/admin/submissions/:id',     authenticate, requireAdmin, requirePermission('moderate_content'), adminGetSubmission);
router.patch('/admin/submissions/:id',   authenticate, requireAdmin, requirePermission('moderate_content'), adminReviewSubmission);
// Community video submissions — 24h auto-publish unless blocked
router.get('/admin/video-submissions',              authenticate, requireAdmin, requirePermission('moderate_content'), adminListVideoSubmissions);
router.post('/admin/video-submissions/:id/approve', authenticate, requireAdmin, requirePermission('moderate_content'), adminApproveVideoSubmission);
router.post('/admin/video-submissions/:id/block',   authenticate, requireAdmin, requirePermission('moderate_content'), adminBlockVideoSubmission);
// Flagged community videos — dismiss, move to the right guide, or delete
router.get('/admin/video-flags',                 authenticate, requireAdmin, requirePermission('moderate_content'), adminListVideoFlags);
router.post('/admin/video-flags/:id/dismiss',    authenticate, requireAdmin, requirePermission('moderate_content'), adminDismissVideoFlag);
router.post('/admin/video-flags/:id/move',       authenticate, requireAdmin, requirePermission('moderate_content'), adminMoveVideoFlag);
router.post('/admin/video-flags/:id/delete',     authenticate, requireAdmin, requirePermission('moderate_content'), adminDeleteVideoFlag);

// Guide catalog CRUD — admin only
router.get('/admin/guides',        authenticate, requireAdmin, requirePermission('moderate_content'), adminListGuides);
router.post('/admin/guides',       authenticate, requireAdmin, requirePermission('moderate_content'), adminCreateGuide);
router.put('/admin/guides/:id',    authenticate, requireAdmin, requirePermission('moderate_content'), adminUpdateGuide);
router.delete('/admin/guides/:id', authenticate, requireAdmin, requirePermission('moderate_content'), adminDeleteGuide);
// D-1294 (17): per-guide human translations — admin only
router.get('/admin/guides/translations/coverage',            authenticate, requireAdmin, requirePermission('moderate_content'), adminGuideTranslationCoverage);
router.get('/admin/guides/:id/translations',                 authenticate, requireAdmin, requirePermission('moderate_content'), adminListGuideTranslations);
router.put('/admin/guides/:id/translations/:locale',        authenticate, requireAdmin, requirePermission('moderate_content'), adminUpsertGuideTranslation);
router.delete('/admin/guides/:id/translations/:locale',     authenticate, requireAdmin, requirePermission('moderate_content'), adminDeleteGuideTranslation);
// D-1301 (24): mentor directory approval — admin only
router.get('/admin/learn-mentors',                          authenticate, requireAdmin, requirePermission('moderate_content'), adminListMentorProfiles);
router.post('/admin/learn-mentors/:mentorId/review',        authenticate, requireAdmin, requirePermission('moderate_content'), adminReviewMentorProfile);
// D-1302 (25): curated skill-goal mapping — admin only
router.get('/admin/skill-goal-mappings',                    authenticate, requireAdmin, requirePermission('moderate_content'), adminListSkillGoalMappings);
router.post('/admin/skill-goal-mappings',                   authenticate, requireAdmin, requirePermission('moderate_content'), adminUpsertSkillGoalMapping);
router.delete('/admin/skill-goal-mappings/:id',             authenticate, requireAdmin, requirePermission('moderate_content'), adminDeleteSkillGoalMapping);
// D-1303 (26): practice-attachment moderation — the existing Learn
// submissions review queue, admin only
router.get('/admin/practice-attachments',                   authenticate, requireAdmin, requirePermission('moderate_content'), adminListPracticeAttachments);
router.patch('/admin/practice-attachments/:id',             authenticate, requireAdmin, requirePermission('moderate_content'), adminReviewPracticeAttachment);
router.get('/admin/practice-attachments/:id/file',          authenticate, requireAdmin, requirePermission('moderate_content'), adminGetPracticeAttachment);
// Lesson prerequisites (Group 16 Slice 8a, 804) — admin-managed, same gate.
router.get('/admin/guides/:id/prerequisites',                 authenticate, requireAdmin, requirePermission('moderate_content'), listGuidePrerequisites);
router.post('/admin/guides/:id/prerequisites',               authenticate, requireAdmin, requirePermission('moderate_content'), addGuidePrerequisite);
router.delete('/admin/guides/:id/prerequisites/:prerequisiteId', authenticate, requireAdmin, requirePermission('moderate_content'), deleteGuidePrerequisite);
// Phase 2: AI tagging — manual re-tag, review queue, marketplace stats
router.post('/admin/guides/:id/tag',        authenticate, requireAdmin, requirePermission('moderate_content'), adminTagGuide);
router.get('/admin/ai-suggestions',         authenticate, requireAdmin, requirePermission('moderate_content'), adminListAiSuggestions);
router.post('/admin/ai-suggestions/:id/approve', authenticate, requireAdmin, requirePermission('moderate_content'), adminApproveSuggestion);
router.post('/admin/ai-suggestions/:id/reject',  authenticate, requireAdmin, requirePermission('moderate_content'), adminRejectSuggestion);
router.get('/admin/marketplace-stats',      authenticate, requireAdmin, requirePermission('moderate_content'), adminMarketplaceStats);

// Assessment rubrics and appeals — admin only (Group 16 Slice 8d, 816/819)
router.get('/admin/assessments/rubrics',        authenticate, requireAdmin, requirePermission('moderate_content'), listRubricsAdmin);
router.post('/admin/assessments/rubrics',       authenticate, requireAdmin, requirePermission('moderate_content'), createRubric);
router.put('/admin/assessments/rubrics/:id',    authenticate, requireAdmin, requirePermission('moderate_content'), updateRubric);
router.delete('/admin/assessments/rubrics/:id', authenticate, requireAdmin, requirePermission('moderate_content'), deleteRubric);
router.get('/admin/assessments/appeals',              authenticate, requireAdmin, requirePermission('moderate_content'), listAppeals);
router.post('/admin/assessments/appeals/:appealId/decide', authenticate, requireAdmin, requirePermission('moderate_content'), decideAppeal);

// Training record corrections — admin only (Group 16 Slice 8j, 849)
router.get('/admin/corrections',              authenticate, requireAdmin, requirePermission('moderate_content'), listCorrectionsAdmin);
router.post('/admin/corrections/:id/decide',  authenticate, requireAdmin, requirePermission('moderate_content'), decideCorrection);

// Cohorts — admin only (Group 16 Slice 8i, 841-845)
router.get('/admin/cohorts',        authenticate, requireAdmin, requirePermission('moderate_content'), listCohortsAdmin);
router.post('/admin/cohorts',       authenticate, requireAdmin, requirePermission('moderate_content'), createCohort);
router.get('/admin/cohorts/:cohortId/enrollments',  authenticate, requireAdmin, requirePermission('moderate_content'), listCohortEnrollments);
router.post('/admin/cohorts/:cohortId/close',       authenticate, requireAdmin, requirePermission('moderate_content'), closeCohort);
router.post('/admin/cohorts/:cohortId/reopen',      authenticate, requireAdmin, requirePermission('moderate_content'), reopenCohort);
router.post('/admin/cohorts/:cohortId/sessions',    authenticate, requireAdmin, requirePermission('moderate_content'), createSession);
router.get('/admin/cohorts/:cohortId/sessions',     authenticate, requireAdmin, requirePermission('moderate_content'), listSessionsAdmin);
router.post('/admin/cohorts/sessions/:sessionId/complete',   authenticate, requireAdmin, requirePermission('moderate_content'), completeCohortSession);
router.post('/admin/cohorts/sessions/:sessionId/cancel',     authenticate, requireAdmin, requirePermission('moderate_content'), cancelCohortSession);
router.post('/admin/cohorts/sessions/:sessionId/attendance', authenticate, requireAdmin, requirePermission('moderate_content'), markAttendance);
router.get('/admin/cohorts/sessions/:sessionId/attendance',  authenticate, requireAdmin, requirePermission('moderate_content'), listSessionAttendance);
router.post('/admin/cohorts/:cohortId/announcements',        authenticate, requireAdmin, requirePermission('moderate_content'), createAnnouncement);
router.get('/admin/cohorts/:cohortId/announcements',         authenticate, requireAdmin, requirePermission('moderate_content'), listAnnouncementsAdmin);
router.delete('/admin/cohorts/:cohortId/announcements/:announcementId', authenticate, requireAdmin, requirePermission('moderate_content'), deleteAnnouncement);
router.get('/admin/cohorts/:cohortId/roster',       authenticate, requireAdmin, requirePermission('moderate_content'), getRoster);

// Product link CRUD — admin only
router.get('/admin/product-links',        authenticate, requireAdmin, requirePermission('moderate_content'), adminListProductLinks);
router.post('/admin/product-links',       authenticate, requireAdmin, requirePermission('moderate_content'), adminCreateProductLink);
router.put('/admin/product-links/:id',    authenticate, requireAdmin, requirePermission('moderate_content'), adminUpdateProductLink);
router.delete('/admin/product-links/:id', authenticate, requireAdmin, requirePermission('moderate_content'), adminDeleteProductLink);

module.exports = router;

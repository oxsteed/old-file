'use strict';

// 2026-12-15 sector audit, investor findings INV-02 (covered in
// investSettlement.db.test.js), INV-03, INV-06, INV-07, INV-08, INV-09.
// Real migrated PostgreSQL only (disposable credit_statement_test).

jest.unmock('pg');
jest.unmock('../utils/transaction');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('CREDIT_GUARD_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
process.env.INVEST_ENABLED = 'true';
process.env.INVEST_COMMITMENTS_ENABLED = 'true';

const describeDatabase = database ? describe : describe.skip;

const crypto = require('crypto');
const pool = require('../db');
const {
  createOpportunity,
  createAgreementVersion,
  setOpportunityStatus,
} = require('../services/invest/participation');
const investApi = require('../services/invest/investApi');
const {
  normalizeInviteLanguage,
  renderInvestorInvitationEmail,
} = require('../services/investorInvitationService');

jest.setTimeout(120000);

test('sector investor DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

// INV-06: branded, localized invitation email with a human expiry.
describe('investor invitation email (INV-06)', () => {
  const expiry = new Date('2026-12-22T15:00:00Z');

  test('uses the shared branded layout and a human expiry, not an ISO timestamp', () => {
    const rendered = renderInvestorInvitationEmail({
      link: 'https://oxsteed.com/investor/invite?id=abc',
      inviteCode: '12345678',
      expiry,
      language: 'en',
    });
    expect(rendered.language).toBe('en');
    expect(rendered.html).toContain('icon-512.png');
    expect(rendered.html).toContain('OxSteed');
    expect(rendered.text).toContain('12345678');
    expect(rendered.text).toContain('December 22, 2026');
    expect(rendered.text).not.toContain('2026-12-22T');
  });

  test('localizes subject and body for the shipped locales', () => {
    const fr = renderInvestorInvitationEmail({
      link: 'https://oxsteed.com/investor/invite?id=abc',
      inviteCode: '12345678',
      expiry,
      language: 'fr-CA',
    });
    expect(fr.language).toBe('fr');
    expect(fr.subject).toContain('invitation privée');
    expect(fr.text).toContain('décembre 2026');
    const ar = renderInvestorInvitationEmail({
      link: 'https://oxsteed.com/investor/invite?id=abc',
      inviteCode: '12345678',
      expiry,
      language: 'ar',
    });
    expect(ar.html).toContain('dir="rtl"');
  });

  test('normalizeInviteLanguage accepts shipped locales only', () => {
    expect(normalizeInviteLanguage('es-MX')).toBe('es');
    expect(normalizeInviteLanguage('ht')).toBe('ht');
    expect(normalizeInviteLanguage('de')).toBeNull();
    expect(normalizeInviteLanguage('')).toBeNull();
    expect(normalizeInviteLanguage(undefined)).toBeNull();
  });
});

describeDatabase('sector investor document, Q and A, and detail rules', () => {
  let ownerId;
  let reviewerId;
  let investorAId;
  let investorBId;
  let outsiderId;
  let businessId;
  let opportunity;
  let publicDocId;
  let applicantsDocId;

  const asUser = (id, role = 'customer') => ({ id, role });

  async function createUser(tag, role = 'customer') {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role)
       VALUES ($1, $2, 'synthetic-unusable', 'Sector', $3, $4)`,
      [id, `sector-inv-${tag}-${id}@example.invalid`, tag, role],
    );
    return id;
  }

  beforeAll(async () => {
    ownerId = await createUser('owner');
    reviewerId = await createUser('reviewer', 'admin');
    investorAId = await createUser('investor-a');
    investorBId = await createUser('investor-b');
    outsiderId = await createUser('outsider');
    const { rows } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, business_type)
       VALUES ($1, 'Sector Investor Entity', 'llc') RETURNING id`,
      [ownerId],
    );
    businessId = rows[0].id;
    opportunity = await createOpportunity({
      businessId,
      createdBy: ownerId,
      title: 'Sector raise',
      purpose: 'Fund a second location.',
      targetCents: 5000000,
      minimumCents: 10000,
      deadlineAt: new Date('2027-06-01T00:00:00Z').toISOString(),
      valuationRule: 'Revenue share of 5 percent of monthly revenue.',
      useOfProceeds: 'Build out the second location.',
      details: { legalDetails: 'Sector LLC, Ohio.', ownership: 'Owner holds all units.', risks: 'Revenue may fall.' },
    });
    const version = await createAgreementVersion({
      opportunityId: opportunity.id,
      body: 'Sector test agreement version 1.',
      createdBy: ownerId,
    });
    opportunity.currentAgreementVersionId = version.id;
    for (const userId of [investorAId, investorBId]) {
      // eslint-disable-next-line no-await-in-loop
      await pool.query(
        `INSERT INTO investment_participation_applications
           (user_id, opportunity_id, status, agreement_version_id, idempotency_key,
            identity_verified, authority_verified)
         VALUES ($1, $2, 'approved', $3, $4, TRUE, TRUE)`,
        [userId, opportunity.id, version.id, `sector-inv-app-${crypto.randomUUID()}`],
      );
    }
    const publicDoc = await investApi.createDocument(ownerId, opportunity.id, {
      title: 'Public deck', storageRef: 's3://private-bucket/public-deck.pdf', visibility: 'public', confidential: false,
    });
    publicDocId = publicDoc.id;
    const applicantsDoc = await investApi.createDocument(ownerId, opportunity.id, {
      title: 'Applicant financials', storageRef: 's3://private-bucket/financials.pdf', visibility: 'applicants', confidential: true,
    });
    applicantsDocId = applicantsDoc.id;
    // The representative who created a document gets its internal
    // fields back; investors never do (INV-09).
    expect(publicDoc.storageRef).toBe('s3://private-bucket/public-deck.pdf');
    expect(publicDoc.uploadedBy).toBe(String(ownerId));
  });

  afterAll(async () => {
    await pool.end();
  });

  test('INV-03: documents of an unpublished opportunity are reviewer/representative only', async () => {
    // Still a draft, even though one document is marked public and the
    // investor holds an approved application.
    await expect(investApi.listDocuments(asUser(investorAId), opportunity.id)).resolves.toEqual([]);
    await expect(investApi.getDocument(asUser(investorAId), publicDocId))
      .rejects.toMatchObject({ code: 'invest_document_not_found' });
    await expect(investApi.canAccessDocument(pool, asUser(outsiderId), {
      opportunity_id: opportunity.id, visibility: 'public',
    })).resolves.toBe(false);

    const ownerDocs = await investApi.listDocuments(asUser(ownerId), opportunity.id);
    expect(ownerDocs).toHaveLength(2);
    expect(ownerDocs.every((d) => d.storageRef && d.uploadedBy)).toBe(true);
    const reviewerDocs = await investApi.listDocuments(asUser(reviewerId, 'admin'), opportunity.id);
    expect(reviewerDocs).toHaveLength(2);
  });

  test('INV-03/09: published documents follow visibility and never leak storage refs to investors', async () => {
    for (const status of ['submitted', 'under_review', 'approved', 'published']) {
      // eslint-disable-next-line no-await-in-loop
      await setOpportunityStatus({ opportunityId: opportunity.id, status });
    }
    const applicantDocs = await investApi.listDocuments(asUser(investorAId), opportunity.id);
    expect(applicantDocs.map((d) => d.id).sort()).toEqual([publicDocId, applicantsDocId].sort());
    for (const doc of applicantDocs) {
      expect(doc).not.toHaveProperty('storageRef');
      expect(doc).not.toHaveProperty('uploadedBy');
    }
    const outsiderDocs = await investApi.listDocuments(asUser(outsiderId), opportunity.id);
    expect(outsiderDocs.map((d) => d.id)).toEqual([publicDocId]);
    expect(outsiderDocs[0]).not.toHaveProperty('storageRef');

    const single = await investApi.getDocument(asUser(outsiderId), publicDocId);
    expect(single).not.toHaveProperty('storageRef');
    expect(single).not.toHaveProperty('uploadedBy');
    await expect(investApi.getDocument(asUser(outsiderId), applicantsDocId))
      .rejects.toMatchObject({ code: 'invest_document_not_found' });

    const reviewerSingle = await investApi.getDocument(asUser(reviewerId, 'admin'), applicantsDocId);
    expect(reviewerSingle.storageRef).toBe('s3://private-bucket/financials.pdf');
  });

  test('INV-08: question lists omit user ids for non-owner non-reviewer viewers', async () => {
    const { rows } = await pool.query(
      `INSERT INTO investment_opportunity_questions
         (opportunity_id, user_id, question, answer, answered_by, status)
       VALUES ($1, $2, 'What is the rent?', 'Fixed for five years.', $3, 'answered')
       RETURNING id`,
      [opportunity.id, investorAId, ownerId],
    );
    const questionId = String(rows[0].id);

    const forB = await investApi.listQuestions(asUser(investorBId), opportunity.id);
    const seenByB = forB.find((q) => q.id === questionId);
    expect(seenByB).toBeTruthy();
    expect(seenByB).not.toHaveProperty('userId');
    expect(seenByB).not.toHaveProperty('answeredBy');
    expect(seenByB.answer).toBe('Fixed for five years.');

    const forA = await investApi.listQuestions(asUser(investorAId), opportunity.id);
    expect(forA.find((q) => q.id === questionId).userId).toBe(String(investorAId));

    const forOwner = await investApi.listQuestions(asUser(ownerId), opportunity.id);
    const seenByOwner = forOwner.find((q) => q.id === questionId);
    expect(seenByOwner.userId).toBe(String(investorAId));
    expect(seenByOwner.answeredBy).toBe(String(ownerId));

    const forReviewer = await investApi.listQuestions(asUser(reviewerId, 'admin'), opportunity.id);
    expect(forReviewer.find((q) => q.id === questionId).userId).toBe(String(investorAId));
  });

  test('INV-07: detail answers are structured data, with no server prose, raw cents, or JS dates', async () => {
    const detail = await investApi.getOpportunityDetail(asUser(investorAId), opportunity.id);
    expect(detail.answers.map((a) => a.key)).toEqual([
      'what', 'who', 'how_much', 'return_offered', 'use_of_proceeds', 'risks', 'when_closes', 'agreement',
    ]);
    for (const answer of detail.answers) {
      expect(answer).not.toHaveProperty('question');
      expect(answer).not.toHaveProperty('answer');
      expect(answer.provenance).toBeTruthy();
      expect(answer.data).toBeTruthy();
    }
    const howMuch = detail.answers.find((a) => a.key === 'how_much');
    expect(howMuch.data.target).toEqual({ amountMinor: 5000000, currency: 'USD' });
    expect(howMuch.data.minimum).toEqual({ amountMinor: 10000, currency: 'USD' });
    expect(howMuch.data.reserved).toEqual({ amountMinor: 0, currency: 'USD' });
    const when = detail.answers.find((a) => a.key === 'when_closes');
    expect(when.data.status).toBe('published');
    expect(when.data.deadlineAt).toBe('2027-06-01T00:00:00.000Z');
    expect(JSON.stringify(detail.answers)).not.toMatch(/\bcents\b|GMT/);

    expect(detail.verification.noteCode).toBe('not_verified');
    expect(detail.verification).not.toHaveProperty('note');
    expect(detail.verification).not.toHaveProperty('verifiedBy');
    for (const doc of detail.documents) {
      expect(doc).not.toHaveProperty('storageRef');
      expect(doc).not.toHaveProperty('uploadedBy');
    }
  });
});

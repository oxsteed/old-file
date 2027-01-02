'use strict';
/**
 * Encryption booking/chat/contact slice gate (D-2860..D-2863):
 * booking recipient/status/sponsor/delivery links and chat agreement
 * tokens hash at rest and show once or yield to authenticated access;
 * booking update emails are field-encrypted on the blind-index path;
 * users contact blind indexes are live with plaintext dual-read.
 * Legacy plaintext dual-reads until the sweeper converts it in place.
 */
const fs = require('fs');
const path = require('path');
const {
  issueBearerToken, hashBearerToken, matchesBearerToken, BEARER_TOKEN_SURFACES,
} = require('../security/bearerTokens');
const { classifyColumn } = require('../security/dataClassification');
const {
  encryptBookingUpdateEmail, decryptBookingUpdateEmail,
  bookingUpdateEmailBlindIndex, userContactBlindIndexes,
} = require('../security/contactFields');
const {
  buildAgreementMarker, parseAgreementMarker, toPublicAgreementCard,
} = require('../services/chatAgreements');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const readRoot = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

describe('booking links (D-2860)', () => {
  test('sweeper surfaces cover recipient/status/sponsor/delivery/chat columns', () => {
    const keys = BEARER_TOKEN_SURFACES.map((s) => `${s.table}.${s.column}`);
    for (const col of [
      'booking_requests.recipient_token', 'booking_requests.status_token',
      'booking_sponsorships.invite_token', 'booking_link_deliveries.token',
      'chat_agreements.token',
    ]) expect(keys).toContain(col);
  });

  test('registry: five token columns hashed, debt baseline pinned at 5600 after explicit reference and verified-DOB classifications', () => {
    for (const [table, column] of [
      ['public.booking_requests', 'recipient_token'],
      ['public.booking_requests', 'status_token'],
      ['public.booking_sponsorships', 'invite_token'],
      ['public.booking_link_deliveries', 'token'],
      ['public.chat_agreements', 'token'],
    ]) {
      const c = classifyColumn(table, column, 'varchar (80)');
      expect(c.class).toBe('S1');
      expect(c.protection).toBe('hashed');
    }
    const registry = JSON.parse(read('security/dataClassificationRegistry.json'));
    expect(registry.header.summary.byProtection['plaintext-debt']).toBe(5600); // 5599 + explicitly reviewed private verified DOB debt
    expect(registry.tables['public.identity_verifications'].verified_dob.slice(0,2)).toEqual(['S3','plaintext-debt']);
    expect(classifyColumn('public.identity_verifications','verified_dob','date')).toMatchObject({class:'S3',protection:'plaintext-debt'});
    expect(registry.debtBaseline).toContain('public.identity_verifications.verified_dob');
    expect(registry.tables['public.oxsteed_credit_cards'].pin_salt.slice(0,2)).toEqual(['O1','plaintext-justified']);
    expect(registry.debtBaseline).not.toContain('public.oxsteed_credit_cards.pin_salt');
    expect(registry.tables['public.lender_bank_method_private'].payment_method_encrypted.slice(0,2)).toEqual(['S2','encrypted']);
    expect(registry.header.summary.byProtection.hashed).toBeGreaterThanOrEqual(291);
    expect(registry.header.summary.byProtection.hashed).toBe(Object.values(registry.tables).flatMap(Object.values).filter(entry=>entry[1]==='hashed').length);
    for (const [table,column,classification] of [
      ['public.dispute_evidence','submission_fingerprint','S1'],
      ['public.clinic_mutation_receipts','request_hash','S3'],
      ['public.shared_carts','conversation_operation_digest','S3'],
      ['public.shared_carts','conversation_payload_digest','S3'],
      ['public.restaurant_media','upload_operation_digest','S3'],
      ['public.restaurant_media','upload_payload_digest','S3'],
      ['public.restaurant_credit_funding_submissions','proof_content_hash','S1'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual([classification,'hashed']);
    expect(registry.tables['public.business_expenses'].create_request_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.booking_requests'].client_request_fingerprint.slice(0,2)).toEqual(['S3','hashed']);
    expect(registry.tables['public.cart_approvals'].review_revision.slice(0,2)).toEqual(['S3','hashed']);
    expect(registry.tables['public.practice_handoff_codes'].code_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.wms_operations'].fingerprint.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.wms_integration_documents'].body_digest.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.header.summary.byProtection.encrypted).toBeGreaterThanOrEqual(166);
    expect(registry.header.summary.byProtection.encrypted).toBe(Object.values(registry.tables).flatMap(Object.values).filter(entry=>entry[1]==='encrypted').length);
    for (const [table,column,classification] of [
      ['public.business_lead_notes','note_ciphertext','S1'],
      ['public.break_types','break_name_ciphertext','S3'],
      ['public.support_shift_break_completions','result_ciphertext','S3'],
      ['public.support_channel_deliveries','outbound_subject_ciphertext','S3'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual([classification,'encrypted']);
    for (const [table, column] of [
      ['public.guest_intake_jsonb_envelopes','fields_encrypted'],
      ['public.guest_intake_jsonb_envelopes','responses_encrypted'],
      ['public.career_job_alert_notification_private','alert_name_encrypted'],
      ['public.career_job_alert_notification_private','title_encrypted'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual(['S3','encrypted']);
    for (const [table,column,classification] of [
      ['public.practice_worlds','display_name','S3'], ['public.practice_inbox_messages','to_address','S2'],
      ['public.practice_inbox_messages','subject','S2'], ['public.practice_inbox_messages','body','S2'],
      ['public.practice_inbox_messages','context','S2'],
    ]) expect(registry.tables[table][column].slice(0,2)).toEqual([classification,'encrypted']);
  });

  test('migration widens, adds delivery/contact storage, backfills nothing', () => {
    const sql = read('migrations/20261223034500_encryption_booking_chat_contact.sql');
    for (const needle of [
      'ALTER COLUMN recipient_token TYPE VARCHAR(80)',
      'ALTER COLUMN invite_token TYPE VARCHAR(80)',
      'ADD COLUMN IF NOT EXISTS token VARCHAR(80)',
      'ADD COLUMN IF NOT EXISTS email_encrypted TEXT',
      'ALTER COLUMN email DROP NOT NULL',
      'ADD COLUMN IF NOT EXISTS email_blind_index TEXT',
      "conrelid = 'public.users'::regclass",
    ]) expect(sql).toContain(needle);
    expect(sql).not.toMatch(/UPDATE\s+public\./i);
  });

  test('create stores hashes, shows once, replay and reads cannot read back', () => {
    const src = read('controllers/bookingController.js');
    expect(src).toContain('issueBearerToken()');
    expect(src).toContain('statusIssue?.stored');
    // Optional chat mirror metadata follows the two fresh tokens.
    expect(src).toContain('data: { ...transformBooking(booking), statusToken, recipientToken, ...(chatMessage ? {mirrorConfirmed:true,chatMessage} : {}) }');
    expect(src.match(/data: \{ \.\.\.transformBooking\(booking\), statusToken, recipientToken/g)).toHaveLength(1);
    expect(src).toContain('data: { ...transformBooking(existing), ...(chatMessage ? {mirrorConfirmed:true,chatMessage} : {}) }');
    expect(src).toContain('recipientIssue?.stored');
    expect(src).not.toContain('recipientToken: booking.recipient_token');
    expect(src).not.toContain('recipientToken: existing.recipient_token');
    expect(src).not.toContain('statusToken: booking.status_token');
    // Notifications carry no usable token.
    expect(src).not.toContain('/bookings/status/${booking.recipient_token}');
    expect(src).not.toContain('/bookings/status/${booking.status_token}');
    const lifecycle = read('services/bookingRequestLifecycle.js');
    expect(lifecycle).toContain('statusTokenOnFile: Boolean(row.status_token)');
    expect(lifecycle).toContain('recipientTokenOnFile: Boolean(row.recipient_token)');
    expect(lifecycle).not.toContain('statusToken: row.status_token');
  });

  test('public/respond lookups dual-read candidates and delivery credentials', () => {
    const src = read('controllers/bookingController.js');
    expect(src).toContain('b.status_token = ANY($1::text[])');
    expect(src).toContain('s.invite_token = ANY($1::text[])');
    expect(src).toContain('delivery_kind');
    expect(src).toContain('matchesBearerToken(token, row.recipient_token)');
    const svc = read('services/bookingRecipientService.js');
    expect(svc).toContain('matchesBearerToken(token, booking.recipient_token)');
    expect(svc).toContain('booking_link_deliveries');
    expect(svc).toContain('revokeLinkDeliveries');
    // Stored hash presented as the token never resolves a party.
    const { token, stored } = issueBearerToken();
    expect(matchesBearerToken(token, stored)).toBe(true);
    expect(matchesBearerToken(stored, stored)).toBe(false);
  });

  test('replace/renew/deliver/sponsor hash, revoke deliveries, notify authenticated', () => {
    const src = read('controllers/bookingRecipientController.js');
    expect(src).not.toContain('newToken()');
    expect(src).toContain('issueBearerToken()');
    expect(src.match(/revokeLinkDeliveries\(booking\.id,\s*kind,\s*client\)/g)).toHaveLength(2);
    expect(src).toContain('revokeLinkDeliveries(booking.id)');
    expect(src).toContain('delivered_to_email_blind_index');
    expect(src).not.toContain('delivered_to_email, delivered_to_user_id');
    expect(src).not.toContain('actionUrl: `/bookings/status/${token}`');
    expect(src).not.toContain('actionUrl: `/bookings/status/${recipientToken}`');
    expect(src).not.toContain('actionUrl: `/bookings/status/${statusToken}`');
    // Sponsor email still carries the shown-once link to its holder.
    expect(src).toContain('/bookings/status/${token} to preview');
  });

  test('card shows fresh links once, on-file reads offer renewal', () => {
    const card = readRoot('client/src/components/booking/BookingRequestCard.jsx');
    expect(card).toContain('freshLinks.statusToken');
    expect(card).toContain('live.statusTokenOnFile');
    expect(card).toContain('live.recipientTokenOnFile');
    expect(card).toContain("t('booking.linkOnFileNote')");
    expect(card).not.toContain('live.statusToken}');
    expect(card).not.toContain('live.recipientToken}');
  });
});

describe('chat agreements (D-2861)', () => {
  test('marker and card carry no token; legacy marker still parses', () => {
    const marker = buildAgreementMarker({
      id: 'a1', token: 'should-not-appear', status: 'shared', version: 2, title: 'Terms',
    });
    expect(marker).toContain('|none|');
    expect(marker).not.toContain('should-not-appear');
    expect(parseAgreementMarker(marker).token).toBe('');
    expect(parseAgreementMarker('[agreement:a1|abc123|shared|v1|Terms]').token).toBe('abc123');
    const card = toPublicAgreementCard({
      id: 'a1', title: 'Terms', body_text: 'x', version: 1, status: 'shared',
      token: hashBearerToken('c'.repeat(64)),
    });
    expect(card.token).toBeUndefined();
    expect(card.tokenOnFile).toBe(true);
  });

  test('writers hash, compares dual-read, local token generator deleted', () => {
    const svc = read('services/chatAgreements.js');
    expect(svc).not.toContain('newAgreementToken');
    expect(svc).toContain("const token = 'none'");
    const ctrl = read('controllers/chatAgreementsController.js');
    expect(ctrl).toContain('issueBearerToken()');
    expect(ctrl).toContain('matchesBearerToken(token, row.token)');
    expect(ctrl).not.toContain('token: agreement.token');
    expect(ctrl).not.toContain('token: updated.token');
    const client = readRoot('client/src/components/helperProfile/chat/messengerAgreements.js');
    expect(client).toContain("const token = 'none'");
    const card = readRoot('client/src/components/helperProfile/chat/AgreementCard.jsx');
    expect(card).not.toContain('initialAgreement?.token');
    expect(card).not.toContain('agreement?.token');
  });
});

describe('contact encryption + blind indexes (D-2862)', () => {
  test('booking update email encrypts, indexes, decrypts, dual-reads legacy', () => {
    const cols = encryptBookingUpdateEmail('booking-1', '  Mom@Example.com ');
    expect(cols.email_encrypted).toMatch(/^v2\./);
    expect(cols.email_encrypted).not.toContain('mom@example.com');
    expect(cols.email_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(cols.email_blind_index).toBe(bookingUpdateEmailBlindIndex('mom@example.com'));
    expect(decryptBookingUpdateEmail({
      booking_id: 'booking-1', email_encrypted: cols.email_encrypted, email: null,
    })).toBe('mom@example.com');
    expect(decryptBookingUpdateEmail({
      booking_id: 'booking-1', email_encrypted: null, email: 'Legacy@Example.com',
    })).toBe('legacy@example.com');
    // AAD binding: another booking cannot decrypt it.
    expect(() => decryptBookingUpdateEmail({
      booking_id: 'booking-2', email_encrypted: cols.email_encrypted, email: null,
    })).toThrow();
    // Fail closed without a binding id.
    expect(() => encryptBookingUpdateEmail(null, 'a@example.com')).toThrow(/fail closed/);
  });

  test('user blind indexes normalize and null empty values', () => {
    const idx = userContactBlindIndexes(' Alice@Example.com ', '+1 (555) 010-2030');
    expect(idx.email_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(idx.phone_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(userContactBlindIndexes(null, null)).toEqual({
      email_blind_index: null, phone_blind_index: null,
    });
  });

  test('writers/readers wired: update email, login, account creation, sweeper', () => {
    const ctrl = read('controllers/bookingRecipientController.js');
    expect(ctrl).toContain('encryptBookingUpdateEmail(booking.id, email)');
    expect(ctrl).toContain('email_blind_index = $3 OR email = $4');
    const svc = read('services/bookingRecipientService.js');
    expect(svc).toContain('decryptBookingUpdateEmail(row)');
    expect(svc).not.toContain('to: row.email');
    const auth = read('controllers/authController.js');
    // The first controlled cohort uses its own strict reader; the global
    // reader must still serve legacy recovery and unrelated surfaces.
    expect(auth).toContain('primarySessionContactRead: sessionContactRead');
    expect(auth).toContain("sessionContactRead.emailLookup(normalizedEmail, { alias: 'u', legacyDual: true })");
    expect(auth).not.toContain("contactRead.emailLookup(normalizedEmail, { alias: 'u', legacyDual: true })");
    const {createUserContactReader, primarySessionContactRead, userContactRead}=require('../security/userContactRead');
    expect(require('../security/userContactReadActivation')).toEqual({encryptedReads:false,primarySessionReads:true,recoveryReads:true,sharedAuthReads:false,verificationResendReads:true,userPasskeyChallengeBinding:false,userPasskeyPostVerifyCommit:false,adminAuthReads:true,adminProfileReads:true,adminDiditStalledReads:true,selfProfileContactWrites:true,adminMessageRecipientReads:false,adminPermissionGrantReads:false});
    expect(primarySessionContactRead.encrypted).toBe(true);
    expect(userContactRead.encrypted).toBe(false);
    const input='alice@example.test';
    const legacy=createUserContactReader({encrypted:false}).emailLookup(input,{alias:'u',legacyDual:true});
    const strict=createUserContactReader({encrypted:true}).emailLookup(input,{alias:'u',legacyDual:true});
    const index=userContactBlindIndexes(input,null).email_blind_index;
    expect(legacy.where).toContain('u.email_blind_index = $2 OR u.email = $1');
    expect(legacy.params).toEqual([input,index]);
    expect(strict.where).toContain('u.email_blind_index = $1');
    expect(strict.where).toContain('u.deleted_at IS NULL');
    expect(strict.where).not.toMatch(/u\.email\b/);
    expect(strict.params).toEqual([index]);
    expect(primarySessionContactRead.emailLookup(input,{alias:'u',legacyDual:true})).toEqual(strict);
    expect(userContactRead.emailLookup(input,{alias:'u',legacyDual:true})).toEqual(legacy);
    // Leg 1 (D-3100) superseded blind-index-only writers with the
    // single dual-write helper.
    expect(auth).toContain('userContactColumns(generateUserId()');
    expect(read('controllers/helperRegistrationController.js'))
      .toContain('userContactColumns(generateUserId()');
    expect(read('models/userModel.js')).toContain('userContactColumns(generateUserId()');
    const sweeper = read('services/encryptionRotationSweeper.js');
    expect(sweeper).toContain('contactEncryption');
    expect(sweeper).toContain('userContactBlindIndexes');
    expect(sweeper).toContain('encryptBookingUpdateEmail(row.booking_id, row.email)');
    const columns = read('security/encryptedColumns.js');
    expect(columns).toContain("column: 'email_encrypted', purpose: 'contact'");
  });

  test('users plaintext stays named debt, blind indexes classified hashed', () => {
    expect(classifyColumn('public.users', 'email', 'varchar').protection).toBe('plaintext-debt');
    expect(classifyColumn('public.users', 'email_blind_index', 'text').protection).toBe('hashed');
    expect(classifyColumn('public.booking_link_update_emails', 'email', 'varchar').protection)
      .toBe('plaintext-debt');
  });
});

describe('admin + five locales (D-2863)', () => {
  test('admin encryption tab shows contact surfaces remaining', () => {
    const page = readRoot('client/src/admin/pages/super/workspaces/ReliabilityPage.jsx');
    expect(page).toContain('contactEncryptionRemaining');
    expect(page).toContain('userContactBlindIndexesRemaining');
    expect(page).toContain('bySurface');
  });

  test('new copy exists in en/es/fr/ht/ar', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(readRoot(`client/src/locales/${lang}.json`));
      expect(catalog.booking.linkShownOnceNote).toBeTruthy();
      expect(catalog.booking.linkOnFileNote).toBeTruthy();
      expect(catalog['wsReliability.encryption.contactEncryptionRemaining']).toBeTruthy();
      expect(catalog['wsReliability.encryption.userContactBlindIndexesRemaining']).toBeTruthy();
    }
  });
});

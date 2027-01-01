'use strict';

/**
 * Groups 5+6 slice D regression tests (no DB).
 * Covers the slice-D gates that can be exercised with a mocked pool:
 * qualification surfacing in transfer candidates (G5-R6 / D-1813),
 * ACTIVE_MEMBER enforcement in the booking-manager gate (G5-R5),
 * the unread-conversations inbox kind (G5-R16), the attendance
 * attestation stamp (G5-R14/R23 / D-1855), and the new notification
 * types (G5-R26 / G5-R35).
 */

jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));
jest.mock('../services/socketService', () => ({
  broadcastToUser: jest.fn(),
  broadcastToConversation: jest.fn(),
  broadcastToBusinessCalendar: jest.fn(),
  userHasBusinessPermission: jest.fn().mockResolvedValue(true),
  io: null,
}));
jest.mock('../services/helperAvailabilityService', () => ({
  isSlotFree: jest.fn(),
  getHelperTimeZone: jest.fn().mockResolvedValue(null),
}));
jest.mock('../services/checkoutPricing', () => ({
  priceServiceBooking: jest.fn().mockResolvedValue({ basePriceCents: 5000, adjustedPriceCents: 5500 }),
}));

const pool = require('../db');
const lifecycle = require('../services/bookingRequestLifecycle');
const { ACTIVE_MEMBER } = require('../services/businessOwner/teamCommon');
const { serializeJob } = require('../services/jobSerializer');
const jobModel = require('../models/jobModel');
const workComms = require('../services/businessOwner/workCommsService');
const { NOTIFICATION_TYPES } = require('../utils/notificationTypeCatalog');
const { staffNotifications } = require('../utils/staffNotificationTemplates');
const { businessTeamNotifications } = require('../utils/businessTeamNotificationTemplates');
const { jobLifecycleNotifications } = require('../utils/jobLifecycleNotificationTemplates');

describe('Groups 5+6 slice D', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('G5-R5: ACTIVE_MEMBER requires both expiry columns live', () => {
    expect(ACTIVE_MEMBER).toMatch("status='active'");
    expect(ACTIVE_MEMBER).toMatch('access_valid_until IS NULL OR access_valid_until > NOW()');
    expect(ACTIVE_MEMBER).toMatch('expires_at IS NULL OR expires_at > NOW()');
  });

  test('G5-R6/D-1813: transfer candidates surface qualified and gate eligible on it', async () => {
    const ownerId = '11111111-1111-4111-8111-111111111111';
    const memberId = '22222222-2222-4222-8222-222222222222';
    pool.query.mockImplementation((sql) => {
      const text = String(sql);
      if (text.includes('UNION ALL')) {
        // One roster query: owner first, then active members.
        return Promise.resolve({ rows: [
          { user_id: ownerId, name: 'Owner', role: 'owner' },
          { user_id: memberId, name: 'Member', role: 'representative' },
        ] });
      }
      if (text.includes('business_service_staff')) {
        // fitFor: the owner is qualified (service staff), the member is not.
        return Promise.resolve({ rows: [
          { user_id: ownerId, qualified: true, available: true, conflict: false, time_off: false, same_day: 0 },
          { user_id: memberId, qualified: false, available: true, conflict: false, time_off: false, same_day: 0 },
        ] });
      }
      if (text.includes('FROM businesses WHERE id')) {
        return Promise.resolve({ rows: [{ tz: 'America/New_York' }] });
      }
      return Promise.resolve({ rows: [] });
    });
    const result = await lifecycle.listBookingTransferCandidates({
      business_id: 7,
      service_id: 'svc-1',
      requested_date: '2026-12-15',
      requested_start_time: '09:00:00',
      requested_end_time: '10:00:00',
      helper_id: null,
    });
    expect(result).not.toBeNull();
    const owner = result.candidates.find((c) => c.user_id === ownerId);
    const member = result.candidates.find((c) => c.user_id === memberId);
    expect(owner.qualified).toBe(true);
    expect(owner.eligible).toBe(true);
    expect(member.qualified).toBe(false);
    expect(member.eligible).toBe(false);
  });

  test('G5-R5: an expired current provider loses the manager gate on a business booking', async () => {
    const userId = '33333333-3333-4333-8333-333333333333';
    pool.query.mockResolvedValue({ rows: [] });
    const allowed = await lifecycle.isBookingManagerForBooking(userId, {
      business_id: 7,
      helper_id: userId,
      status: 'pending',
    });
    expect(allowed).toBe(false);
    expect(pool.query).toHaveBeenCalled();
  });

  test('G5-R16: the inbox gains an unread-conversations kind from existing counts', async () => {
    pool.query.mockImplementation((sql) => {
      const text = String(sql);
      if (text.includes("'owner' AS role") && text.includes('business_members bm')) return Promise.resolve({rows:[{business_id:7,role:'owner',membership_id:null}]});
      if (text.includes('business_work_inbox_state')) return Promise.resolve({ rows: [] });
      if (text.includes('business_conversations bc')) {
        return Promise.resolve({ rows: [{
          id: 'conv-1', kind: 'message', appointment_id: null,
          created_at: new Date().toISOString(), preview: 'Hello, is the visit still on?',
          from_name: 'Customer', conversation_id: 'conv-1', unread_count: '2',
        }] });
      }
      return Promise.resolve({ rows: [] });
    });
    const inbox = await workComms.inbox(7, '44444444-4444-4444-8444-444444444444');
    const messages = inbox.items.filter((i) => i.kind === 'message');
    expect(messages).toHaveLength(1);
    expect(messages[0].unread).toBe(true);
    expect(messages[0].conversation_id).toBe('conv-1');
    expect(inbox.unread).toBeGreaterThanOrEqual(1);
  });

  test('D-1855: confirmAttendance stamps self_attested in metadata', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'job-1', attendance_confirmed_at: new Date() }] });
    await jobModel.confirmAttendance('job-1', 'helper-1');
    const sql = String(pool.query.mock.calls[0][0]);
    expect(sql).toMatch('attendance_attestation_method');
    expect(sql).toMatch('self_attested');
  });

  test('D-1855: customer confirmation upgrades the stamp to customer_confirmed', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'job-1' }] });
    await jobModel.confirmAttendanceByCustomer('job-1', 'client-1');
    const sql = String(pool.query.mock.calls[0][0]);
    expect(sql).toMatch('attendance_attestation_method');
    expect(sql).toMatch('customer_confirmed');
    expect(sql).toMatch('attendance_confirmed_at IS NOT NULL');
  });

  test('D-1855: the serializer exposes attestation_method to the parties, never to the public', () => {
    const row = {
      id: 'job-1', client_id: 'c1', assigned_helper_id: 'h1',
      metadata: { attendance_attestation_method: 'customer_confirmed' },
    };
    expect(serializeJob(row, { user: { id: 'h1' } }).attestation_method).toBe('customer_confirmed');
    expect(serializeJob(row, { user: { id: 'someone-else' } }).attestation_method).toBeUndefined();
  });

  test('G5-R26/G5-R35: the new notification types are catalogued with five-locale templates', () => {
    const types = new Set(NOTIFICATION_TYPES.map((t) => t.type));
    expect(types.has('business_end_of_shift_review')).toBe(true);
    expect(types.has('membership_expiry_cleared')).toBe(true);
    expect(types.has('job_attendance_customer_confirmed')).toBe(true);
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      expect(staffNotifications.membership_expiry_cleared.title[lang]).toBeTruthy();
      expect(staffNotifications.membership_expiry_cleared.body[lang]).toBeTruthy();
      expect(businessTeamNotifications.business_end_of_shift_review.title[lang]).toBeTruthy();
      expect(businessTeamNotifications.business_end_of_shift_review.body[lang]).toBeTruthy();
      expect(jobLifecycleNotifications.job_attendance_customer_confirmed.title[lang]).toBeTruthy();
      expect(jobLifecycleNotifications.job_attendance_customer_confirmed.body[lang]).toBeTruthy();
    }
  });
});

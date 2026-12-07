import api from './axios';

export const schedulingApi = {
// Group 10 Slice E (G10-39 residual, D-1430): the dead wrappers are
// deleted — getConsultantAvailability, setAvailability, getBlockedDates,
// addBlockedDate, removeBlockedDate, getSessionDetailByConsulting, and
// listAttendance had zero callers. The availability and by-consulting
// server endpoints stay: ConsultantAvailabilityPage and the admin session
// detail page call them with raw axios. The attendance list endpoint is
// deleted server-side; appointment detail already returns attendance.
  // Get available slots for a consultant on a specific date. With a
  // timezone, the response carries both the canonical slots (what booking
  // posts) and the slots converted to the client's zone (Group 10 item
  // 517); without it the legacy bare array is returned.
  getAvailableSlots: (consultantId, date, durationMinutes = 60, timezone = null) => {
    return api.get(`/scheduling/consultants/${consultantId}/available-slots`, {
      params: { date, durationMinutes, ...(timezone ? { timezone } : {}) },
    });
  },

  // Get next available dates for a consultant. With a timezone the
  // response carries converted slot times alongside the canonical ones.
  getNextAvailableDates: (consultantId, daysAhead = 30, durationMinutes = 60, timezone = null) => {
    return api.get(`/scheduling/consultants/${consultantId}/next-available`, {
      params: { daysAhead, durationMinutes, ...(timezone ? { timezone } : {}) },
    });
  },

  // Create the pending_confirmation scheduled row for a consulting session
  // (unblocks payment-intent, then booking). preferredDate is validated
  // server-side only and is not stored as the booked time.
  createScheduledSession: (consultingSessionId, consultantId = null, preferredDate = null) => {
    return api.post('/scheduling/sessions', {
      consultingSessionId,
      ...(consultantId ? { consultantId } : {}),
      ...(preferredDate ? { preferredDate } : {}),
    });
  },

  // Book a time slot for a consulting session. meetingType is the Group 10
  // item 507 engagement format (zoom, google_meet, phone, in_person).
  // Group 10 audit cycle, slice D (G10-34, item 21): no meetingLink is
  // sent anymore. The server resolves the link from the consultant's own
  // profile; the client never supplies their own session's link.
  bookTimeSlot: (sessionId, consultantId, date, startTime, durationMinutes = 120, timezone = 'America/New_York', meetingType = 'zoom') => {
    return api.post(`/scheduling/sessions/${sessionId}/book-slot`, {
      consultantId,
      date,
      startTime,
      durationMinutes,
      timezone,
      meetingType,
    });
  },

  // Group 10 Slice C (518-520): one appointment with its reschedule
  // proposals and attendance confirmations.
  getSessionDetail: (scheduledSessionId) => {
    return api.get(`/scheduling/sessions/${scheduledSessionId}`);
  },

  // Propose a new time for a confirmed appointment.
  proposeReschedule: (scheduledSessionId, { date, startTime, durationMinutes, reason }) => {
    return api.post(`/scheduling/sessions/${scheduledSessionId}/reschedules`, {
      date,
      startTime,
      durationMinutes,
      reason,
    });
  },

  // Answer a reschedule proposal.
  acceptReschedule: (scheduledSessionId, proposalId) => {
    return api.post(`/scheduling/sessions/${scheduledSessionId}/reschedules/${proposalId}/accept`);
  },

  declineReschedule: (scheduledSessionId, proposalId, reason = null) => {
    return api.post(`/scheduling/sessions/${scheduledSessionId}/reschedules/${proposalId}/decline`, { reason });
  },

  withdrawReschedule: (scheduledSessionId, proposalId) => {
    return api.post(`/scheduling/sessions/${scheduledSessionId}/reschedules/${proposalId}/withdraw`);
  },

  // Cancel an appointment. Refunds stay on the admin refund endpoint.
  cancelSession: (scheduledSessionId, { reason = null, refundRequested = false } = {}) => {
    return api.post(`/scheduling/sessions/${scheduledSessionId}/cancel`, {
      reason,
      refund_requested: refundRequested,
    });
  },

  // Confirm the caller's own attendance (once the start has passed).
  confirmAttendance: (scheduledSessionId) => {
    return api.post(`/scheduling/sessions/${scheduledSessionId}/attendance`);
  },

  // The consultant's own appointments, for the contractor dashboard.
  listMyConsultantSessions: () => {
    return api.get('/consulting/contractor/sessions');
  },
};

export default schedulingApi;

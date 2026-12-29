import api from './axios';

// Clinic module (Phase 1/2): clinics, staff, patients, visits, queue.
// Patient identity and clinical text are decrypted server-side for
// clinic members only; the queue endpoint never returns names.

export async function listMyClinics() {
  const { data } = await api.get('/clinic/mine');
  return data;
}

export async function createClinic(payload) {
  const { data } = await api.post('/clinic', payload);
  return data;
}

export async function addStaffMember(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/staff`, payload);
  return data;
}

export async function listStaff(clinicId) {
  const { data } = await api.get(`/clinic/${clinicId}/staff`);
  return data;
}

export async function deactivateStaffMember(clinicId, userId) {
  const { data } = await api.delete(`/clinic/${clinicId}/staff/${userId}`);
  return data;
}

export async function bookAppointment(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments`, payload);
  return data;
}

export async function listAppointments(clinicId, date) {
  const { data } = await api.get(`/clinic/${clinicId}/appointments`, {
    params: date ? { date } : {},
  });
  return data;
}

export async function cancelAppointment(clinicId, appointmentId) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments/${appointmentId}/cancel`);
  return data;
}

export async function noShowAppointment(clinicId, appointmentId) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments/${appointmentId}/no-show`);
  return data;
}

export async function arriveAppointment(clinicId, appointmentId) {
  const { data } = await api.post(`/clinic/${clinicId}/appointments/${appointmentId}/arrive`);
  return data;
}

export async function updatePatient(clinicId, patientId, payload) {
  const { data } = await api.put(`/clinic/${clinicId}/patients/${patientId}`, payload);
  return data;
}

export async function registerPatient(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/patients`, payload);
  return data;
}

export async function listPatients(clinicId, params = {}) {
  const { data } = await api.get(`/clinic/${clinicId}/patients`, { params });
  return data;
}

export async function findPatientByPhone(clinicId, phone) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/by-phone`, {
    params: { phone },
  });
  return data;
}

export async function findPatientByCode(clinicId, code) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/by-code`, {
    params: { code },
  });
  return data;
}

export async function getPatient(clinicId, patientId) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/${patientId}`);
  return data;
}

export async function listPatientVisits(clinicId, patientId) {
  const { data } = await api.get(`/clinic/${clinicId}/patients/${patientId}/visits`);
  return data;
}

export async function checkInVisit(clinicId, payload) {
  const { data } = await api.post(`/clinic/${clinicId}/visits`, payload);
  return data;
}

export async function listQueue(clinicId, date) {
  const { data } = await api.get(`/clinic/${clinicId}/queue`, {
    params: date ? { date } : {},
  });
  return data;
}

export async function transitionVisit(clinicId, visitId, status) {
  const { data } = await api.post(`/clinic/${clinicId}/visits/${visitId}/transition`, { status });
  return data;
}

export async function recordEncounter(clinicId, visitId, payload) {
  const { data } = await api.put(`/clinic/${clinicId}/visits/${visitId}/encounter`, payload);
  return data;
}

const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { build } = require('esbuild'), { chromium } = require('playwright-core');

test('clinic workspace: queue privacy, transitions, chart encounter, Creole labels', { timeout: 90000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const en = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json')));
  const ht = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/ht.json')));
  const bundle = await build({
    stdin: {
      resolveDir: root, loader: 'jsx', contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import Workspace from './src/pages/clinic/ClinicWorkspacePage';
const i = createInstance();
await i.init({ lng: 'en', resources: { en: { translation: ${JSON.stringify(en)} }, ht: { translation: ${JSON.stringify(ht)} } } });
window.creole = async () => { await i.changeLanguage('ht'); };
createRoot(document.getElementById('root')).render(
  <I18nextProvider i18n={i}>
    <MemoryRouter initialEntries={['/clinic/c1']}>
      <Routes><Route path="/clinic/:clinicId" element={<Workspace />} /></Routes>
    </MemoryRouter>
  </I18nextProvider>);`,
    },
    bundle: true, write: false, format: 'esm', jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'clinic-fixture',
      setup(p) {
        const mocks = {
          shell: `export default function PageShell({ children }) { return <main>{children}</main>; }`,
          axios: `
window.__queue = [
  { id: 'v1', clinicId: 'c1', patientId: 'p1', patientCode: 'P-00001', visitDate: '2026-12-29', queueToken: 1, visitType: 'walk_in', status: 'waiting', checkedInAt: '2026-12-29T13:00:00Z', startedAt: null },
  { id: 'v2', clinicId: 'c1', patientId: 'p2', patientCode: 'P-00002', visitDate: '2026-12-29', queueToken: 2, visitType: 'follow_up', status: 'in_consultation', checkedInAt: '2026-12-29T13:05:00Z', startedAt: '2026-12-29T13:10:00Z' },
];
window.__patient = { id: 'p2', clinicId: 'c1', patientCode: 'P-00002', firstName: 'Marie', lastName: 'Jean', phone: '+50934567890', secondaryPhone: null, address: 'Delmas 33', emergencyContactName: null, emergencyContactPhone: null, allergies: 'Penicillin', chronicConditions: null, notes: null, sex: 'female', dateOfBirth: '1990-04-02', ageYears: null, bloodType: 'O+', createdAt: '2026-12-29T12:00:00Z', updatedAt: '2026-12-29T12:00:00Z' };
window.__visit = { id: 'v2', clinicId: 'c1', patientId: 'p2', visitDate: '2026-12-29', queueToken: 2, visitType: 'follow_up', status: 'in_consultation', chiefComplaint: 'Fever', diagnosis: null, diagnosisNotes: null, treatmentNotes: null, vitals: { temperatureC: 38.4 }, clinicianUserId: 'u1', checkedInAt: '2026-12-29T13:05:00Z', startedAt: '2026-12-29T13:10:00Z', completedAt: null };
window.__meds = [{ id: 'm1', clinicId: 'c1', name: 'Paracetamol', genericName: null, strength: '500mg', form: 'tablet', unitLabel: 'tablet', reorderThreshold: 10, isActive: true, usableStock: 90, expiredStock: 0, earliestExpiry: '2027-06-01', lowStock: false }];
window.__rx = [];
window.__dispenseOperations = [];
export default {
  get: async (url) => {
    if (url === '/clinic/mine') return { data: [{ id: 'c1', name: 'Clinique Espoir', commune: 'Delmas', department: 'Ouest', default_currency: 'HTG', role: 'owner' }] };
    if (url === '/clinic/c1/queue') return { data: structuredClone(window.__queue) };
    if (url === '/clinic/c1/patients/p1') return { data: {...window.__patient, id:'p1', firstName:'Synthetic', lastName:'A', patientCode:'P-00001'} };
    if (url === '/clinic/c1/patients/p1/visits') return { data: [{...window.__visit, id:'v1',patientId:'p1'}] };
    if (url === '/clinic/c1/visits/v1/prescriptions') return new Promise(resolve => { window.__resolveA = () => resolve({data:[{...window.__rx[0],id:'old',medicationName:'OLD A MEDICATION'}]}); });
    if (url === '/clinic/c1/visits/v1/lab-orders') return new Promise(resolve => { window.__resolveLabA = () => resolve({data:[{id:'old-lab',testName:'OLD A LAB',status:'ordered'}]}); });
    if (url === '/clinic/c1/visits/v2/lab-orders') { if(window.__failLab)throw new Error('synthetic lab failure'); return {data:[]}; }
    if (url === '/clinic/c1/patients/p2') return { data: structuredClone(window.__patient) };
    if (url === '/clinic/c1/patients/p2/visits') return { data: [structuredClone(window.__visit)] };
    if (url === '/clinic/c1/patients') return { data: [structuredClone(window.__patient)] };
    if (url === '/clinic/c1/medications') return { data: structuredClone(window.__meds) };
    if (url === '/clinic/c1/visits/v2/prescriptions') return { data: structuredClone(window.__rx) };
    if (url === '/clinic/c1/pharmacy/pending') {
      const rows=structuredClone(window.__rx.filter((r) => r.status === 'pending' || r.status === 'partially_dispensed'));
      if(window.__failPending) throw Error('synthetic pending failure');
      if(window.__holdPending){window.__holdPending=false;await new Promise(resolve=>{window.__releasePending=resolve;});}
      return {data:rows};
    }
    if (url === '/clinic/c1/pharmacy/expiring') { window.__expiryReads=(window.__expiryReads||0)+1; if(window.__failExpiry) throw Error('synthetic expiry read failure'); return { data: [] }; }
    if (url.endsWith('/access-log')) { if(window.__failAccess) throw Error('synthetic access read failure'); return { data: [] }; }
    if (url === '/clinic/c1/billing/reconciliation') return {data:{tenders:[],invoices:[],unverifiedOutstanding:[]}};
    if (['/clinic/c1/lab/tests','/clinic/c1/appointments','/clinic/c1/appointments/overdue','/clinic/c1/reminders/due','/clinic/c1/invoices'].includes(url) || url.endsWith('/reminders')) return {data:[]};
    throw new Error('unexpected GET ' + url);
  },
  post: async (url, body) => {
    if (url === '/clinic/c1/patients/by-code') {
      if(body.code==='ERROR')throw Error('synthetic read failure');
      if(body.code==='NONE')throw {response:{status:404}};
      return {data:structuredClone(window.__patient)};
    }
    if (url === '/clinic/c1/patients/by-phone') return {data:[structuredClone(window.__patient),{...window.__patient,id:'p1',patientCode:'P-00001',firstName:'Synthetic',lastName:'A'}]};

    if (url === '/clinic/c1/visits/v1/transition') {
      const row = window.__queue.find((v) => v.id === 'v1');
      row.status = body.status;
      return { data: { ...window.__visit, id: 'v1', status: body.status } };
    }
    if (url === '/clinic/c1/visits/v2/prescriptions') {
      const rx = { id: 'rx1', clinicId: 'c1', visitId: 'v2', patientId: 'p2', patientCode: 'P-00002', medicationId: body.medicationId, medicationName: 'Paracetamol', strength: '500mg', form: 'tablet', unitLabel: 'tablet', quantityPrescribed: body.quantity, quantityDispensed: 0, quantityRemaining: body.quantity, instructions: { dosage: body.dosage || null, frequency: body.frequency || null, duration: body.duration || null, notes: body.notes || null }, status: 'pending', createdAt: '2026-12-29T13:20:00Z' };
      window.__rx.push(rx);
      return { data: {...structuredClone(rx),operationId:body.operationId,replayed:false} };
    }
    if (url === '/clinic/c1/dispenses') {
      if (!/^[a-f0-9-]{36}$/i.test(body.operationId)) throw new Error('fixture dispense requires explicit operation UUID');
      const rx = window.__rx.find((r) => r.id === body.prescriptionId);
      const previous = window.__dispenseOperations.find(op => op.operationId === body.operationId);
      if (previous && (previous.prescriptionId !== body.prescriptionId || previous.quantity !== body.quantity))
        throw new Error('fixture dispense intent differs');
      if (!previous) {
        window.__dispenseOperations.push(structuredClone(body));
        rx.quantityDispensed += body.quantity;
        rx.quantityRemaining -= body.quantity;
        rx.status = rx.quantityRemaining === 0 ? 'dispensed' : 'partially_dispensed';
      }
      return { data: { dispense: { id: 'd1', operationId: body.operationId, quantity: body.quantity, status: 'completed' }, allocations: [], prescription: structuredClone(rx), replayed: !!previous } };
    }
    throw new Error('unexpected POST ' + url);
  },
  put: async (url, body) => {
    if (url === '/clinic/c1/visits/v2/encounter') {
      Object.assign(window.__visit, body, { vitals: body.vitals || window.__visit.vitals });
      return { data: structuredClone(window.__visit) };
    }
    if (url === '/clinic/c1/patients/p1') return { data: {...window.__patient, id:'p1', firstName:'Synthetic', lastName:'A', patientCode:'P-00001'} };
    if (url === '/clinic/c1/patients/p1/visits') return { data: [{...window.__visit, id:'v1',patientId:'p1'}] };
    if (url === '/clinic/c1/visits/v1/prescriptions') return new Promise(resolve => { window.__resolveA = () => resolve({data:[{...window.__rx[0],id:'old',medicationName:'OLD A MEDICATION'}]}); });
    if (url === '/clinic/c1/visits/v1/lab-orders') return new Promise(resolve => { window.__resolveLabA = () => resolve({data:[{id:'old-lab',testName:'OLD A LAB',status:'ordered'}]}); });
    if (url === '/clinic/c1/visits/v2/lab-orders') { if(window.__failLab)throw new Error('synthetic lab failure'); return {data:[]}; }
    if (url === '/clinic/c1/patients/p2') {
      for (const [k, v] of Object.entries(body)) if (v !== undefined) window.__patient[k] = v;
      return { data: structuredClone(window.__patient) };
    }
    throw new Error('unexpected PUT ' + url);
  },
};`,
        };
        p.onResolve({ filter: /components\/PageShell$/ }, () => ({ path: 'shell', namespace: 'fixture' }));
        p.onResolve({ filter: /(^|\/)axios$/ }, () => ({ path: 'axios', namespace: 'fixture' }));
        p.onLoad({ filter: /.*/, namespace: 'fixture' }, (a) => ({ contents: mocks[a.path], loader: 'jsx', resolveDir: root }));
      },
    }],
  });
  const browser = await chromium.launch({ headless: true, ...(process.env.CLINIC_CHROME ? { executablePath: process.env.CLINIC_CHROME } : { channel: 'chrome' }) });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const css = fs.readFileSync(path.join(root, 'src/pages/clinic/ClinicWorkspace.css'), 'utf8');
    // Loopback is a browser secure context; fulfill every request locally
    // so WebCrypto works without a real server, certificate or any network.
    await page.route('http://127.0.0.1/**', (route) => new URL(route.request().url()).pathname === '/app.js'
      ? route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text })
      : route.fulfill({ contentType: 'text/html', body: `<style>${css}</style><div id='root'></div><script type='module' src='/app.js'></script>` }));
    await page.goto('http://127.0.0.1');
    assert.equal(await page.evaluate(() => window.isSecureContext && typeof crypto.randomUUID === 'function' && !!crypto.subtle), true);
    const tr = en.clinic;

    // Tenant identity leads; the live pulse counts both states.
    await page.getByRole('heading', { name: 'Clinique Espoir' }).waitFor();
    const pulse = page.locator('.clinic-pulse');
    await pulse.getByText(tr.queue.waitingCount, { exact: false }).waitFor();
    await pulse.getByText(tr.queue.inConsultCount, { exact: false }).waitFor();
    assert.match(await pulse.innerText(), /1\s+waiting/);
    assert.match(await pulse.innerText(), /1\s+in consultation/);

    // Queue privacy: tokens and codes only, never a patient name.
    await page.getByText('P-00001', { exact: true }).waitFor();
    assert.equal(await page.getByText('Marie', { exact: false }).count(), 0);
    assert.equal(await page.getByText('Jean', { exact: false }).count(), 0);

    // Start the waiting visit from the queue; its chip flips state.
    const firstRow = page.locator('.clinic-row', { hasText: 'P-00001' });
    await firstRow.getByRole('button', { name: tr.queue.start, exact: true }).click();
    await firstRow.getByText(tr.statuses.in_consultation, { exact: true }).waitFor();

    // Open the chart of the patient in consultation: the name and the
    // allergy warning live here, beside the encounter form.
    const secondRow = page.locator('.clinic-row', { hasText: 'P-00002' });
    await secondRow.getByRole('button', { name: tr.queue.openChart, exact: true }).click();
    await page.getByRole('heading', { name: 'Marie Jean' }).waitFor();
    await page.getByText('Penicillin', { exact: false }).waitFor();
    await page.getByLabel(tr.chart.diagnosis, { exact: true }).fill('Malaria');
    await page.getByRole('button', { name: tr.chart.save, exact: true }).click();
    await page.getByText(tr.chart.saved, { exact: true }).waitFor();

    // Profile correction: a clinician records a newly learned allergy on
    // the standing profile, and the warning chip updates in place.
    await page.getByRole('button', { name: tr.chart.editProfile, exact: true }).click();
    await page.getByLabel(tr.patient.allergies, { exact: true }).fill('Penicillin, Sulfa');
    await page.getByRole('button', { name: tr.chart.saveProfile, exact: true }).click();
    await page.getByText('Sulfa', { exact: false }).waitFor();

    // Prescribe from the chart, then dispense from the pharmacy tab.
    await page.locator('select:has(option[value="m1"])').selectOption('m1');
    await page.getByLabel(tr.pharmacy.quantity, { exact: true }).fill('30');
    await page.getByLabel(tr.chart.dosage, { exact: true }).fill('1 tablet');
    await page.getByRole('button', { name: tr.chart.prescribe, exact: true }).click();
    await page.getByText('Paracetamol', { exact: false }).first().waitFor();
    await page.getByRole('button', { name: tr.tabs.pharmacy, exact: true }).click();
    await page.getByText(tr.pharmacy.pendingTitle, { exact: true }).waitFor();
    await page.getByRole('button', { name: tr.pharmacy.dispense, exact: true }).click();
    await page.getByText(tr.pharmacy.pendingEmpty, { exact: true }).waitFor();
    const dispenseProof=await page.evaluate(()=>({operations:window.__dispenseOperations,quantityDispensed:window.__rx[0].quantityDispensed,
      pending:sessionStorage.getItem('oxs:clinic-pending:c1:dispense')}));
    assert.equal(dispenseProof.operations.length,1);
    assert.equal(dispenseProof.operations[0].prescriptionId,'rx1');
    assert.equal(dispenseProof.quantityDispensed,30);
    assert.match(dispenseProof.operations[0].operationId,/^[a-f0-9-]{36}$/i);
    assert.equal(dispenseProof.pending,null);

    // CL1: force A to complete after B. A is never rendered under B's header.
    await page.getByRole('button', { name: tr.tabs.queue, exact: true }).click();
    await firstRow.getByRole('button', { name: tr.queue.openChart, exact: true }).click();
    await page.getByRole('heading', { name: 'Synthetic A' }).waitFor();
    await page.waitForFunction(() => typeof window.__resolveA === 'function');
    await page.getByRole('button', { name: tr.tabs.queue, exact: true }).click();
    await secondRow.getByRole('button', { name: tr.queue.openChart, exact: true }).click();
    await page.getByRole('heading', { name: 'Marie Jean' }).waitFor();
    await page.waitForFunction(() => typeof window.__resolveLabA === 'function');
    await page.evaluate(() => {window.__resolveA();window.__resolveLabA();});
    await page.getByText('Paracetamol', { exact: false }).first().waitFor();
    assert.equal(await page.getByText('OLD A MEDICATION', { exact: false }).count(), 0);
    assert.equal(await page.getByText('OLD A LAB', { exact: false }).count(), 0);

    // CL2: both appointment and invoice creation require a new explicit
    // patient selection after zero results, ambiguity, or a failed lookup.
    for (const [tab, submit] of [[tr.tabs.appointments,tr.appointments.bookButton],[tr.tabs.billing,tr.billing.createButton]]) {
      await page.getByRole('button',{name:tab,exact:true}).click();
      const query=page.getByPlaceholder(tr.checkin.searchPlaceholder);
      const search=page.getByRole('button',{name:tr.search,exact:true});
      const submitButton=page.getByRole('button',{name:submit,exact:true});
      for (const invalid of ['NONE','1234567890','ERROR']) {
        await query.fill('P-00002');await search.click();
        await page.getByRole('button',{name:tr.checkin.select,exact:true}).first().click();
        await page.waitForFunction(() => [...document.querySelectorAll('button[type="submit"]')].some(button=>!button.disabled));
        await query.fill(invalid);
        assert.equal(await submitButton.isDisabled(),true);
        await search.click();
        if(invalid==='1234567890') await page.getByText('Synthetic A',{exact:true}).waitFor();
        else if(invalid==='NONE') await page.getByText(tr.checkin.notFound,{exact:true}).waitFor();
        else await page.getByText(tr.loadError,{exact:false}).first().waitFor();
        assert.equal(await submitButton.isDisabled(),true);
      }
    }

    // CL3: a failed prescription read is not rendered as empty; independent
    // expiry panel failure preserves pending prescriptions and offers retry.
    const expiryBefore=await page.evaluate(()=>{window.__failExpiry=true;return window.__expiryReads||0;});
    await page.getByRole('button',{name:tr.tabs.pharmacy,exact:true}).click();
    const retry = page.getByRole('button',{name:en.common.retry,exact:true});
    await retry.waitFor();
    assert.equal(await page.evaluate(()=>window.__expiryReads),expiryBefore+1);
    await page.getByText(tr.pharmacy.pendingEmpty,{exact:true}).waitFor();
    await page.evaluate(() => { window.__failExpiry = false; });
    // Expiry refetch can re-render the alert; re-resolve Retry until it clears.
    const retryDeadline = Date.now() + 15000;
    while (Date.now() < retryDeadline) {
      const retryBtn = page.getByRole('button', { name: en.common.retry, exact: true });
      if ((await retryBtn.count()) === 0) break;
      await retryBtn.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(120);
    }
    assert.equal(await page.getByRole('button', { name: en.common.retry, exact: true }).count(), 0);


    assert.equal(await page.evaluate(()=>window.__expiryReads),expiryBefore+2);
    await page.getByRole('button',{name:tr.tabs.queue,exact:true}).click();
    await page.evaluate(()=>{window.__failPending=true;});
    await page.getByRole('button',{name:tr.tabs.pharmacy,exact:true}).click();
    await page.getByRole('button',{name:en.common.retry,exact:true}).waitFor();
    assert.equal(await page.getByText(tr.pharmacy.pendingEmpty,{exact:true}).count(),0);
    await page.getByRole('button',{name:tr.tabs.queue,exact:true}).click();
    await page.evaluate(()=>{window.__failPending=false;window.__holdPending=true;window.__rx=[];});
    await page.getByRole('button',{name:tr.tabs.pharmacy,exact:true}).click();
    await page.waitForFunction(()=>typeof window.__releasePending==='function');
    await page.getByRole('button',{name:tr.tabs.queue,exact:true}).click();
    await page.evaluate(()=>{window.__rx=[{id:'late-pending',status:'pending',patientCode:'P-LATE',medicationName:'Synthetic pending',strength:'500mg',instructions:{},quantityRemaining:1,quantityPrescribed:1}];});
    await page.getByRole('button',{name:tr.tabs.pharmacy,exact:true}).click();
    await page.getByText('Synthetic pending',{exact:false}).waitFor();
    await page.evaluate(()=>window.__releasePending());
    await page.waitForTimeout(100);
    assert.equal(await page.getByText('Synthetic pending',{exact:false}).count(),1);

    // Creole: the same workspace renders Haitian Creole labels.
    await page.evaluate(() => window.creole());
    await page.getByRole('button', { name: ht.clinic.tabs.queue, exact: true }).waitFor();
    await page.getByRole('button', { name: ht.clinic.tabs.queue, exact: true }).click();
    await pulse.getByText(ht.clinic.queue.inConsultCount, { exact: false }).waitFor();

    // Phone width: no horizontal overflow in the queue view.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

// Group 11 Slice 2e: owner maintenance surfaces (591, 594, 595, 600).
// Maintenance calendar per tool, safety documents per listing,
// the return-to-availability checklist, and repeat-renter follow-up.
// All state lives on the server; the panel only renders and posts.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { toolRentalsApi } from '../api/toolRentals';
import { formatDate } from '../lib/format';
import SectionLoadError from './SectionLoadError';
import './ToolOwnerMaintainPanel.css';

const CHECKLIST_LABELS = {
  condition_report_filed: 'toolRentals.checklistConditionReport',
  no_unresolved_missing_accessories: 'toolRentals.checklistMissingAccessories',
  no_open_damage_claim: 'toolRentals.checklistDamageClaim',
  cleaning_confirmed: 'toolRentals.checklistCleaning',
};

export default function ToolOwnerMaintainPanel({ tools = [] }) {
  const { t } = useTranslation();
  const id = useId();
  const [selected, setSelected] = useState('');
  const [events, setEvents] = useState([]);
  const [docs, setDocs] = useState([]);
  const [checklist, setChecklist] = useState(null);
  const [cleaningConfirmed, setCleaningConfirmed] = useState(false);
  const [eventDraft, setEventDraft] = useState({ title: '', date: '', notes: '' });
  const [docTitle, setDocTitle] = useState('');
  const [docFile, setDocFile] = useState(null);
  const [repeatRenters, setRepeatRenters] = useState([]);
  const [followupDraft, setFollowupDraft] = useState({});
  const [loaded, setLoaded] = useState(false);
  // D-3080: each read settles on its own. Failure is named with retry
  // and keeps stale rows for the same tool; switching tools clears
  // wrong-context rows first, so one tool never wears another's data.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: false }));
  const loadedToolRef = useRef('');

  const loadEvents = useCallback(async (toolId) => {
    try { const m = await toolRentalsApi.getMaintenanceEvents(toolId); setEvents(m.events || []); clearSectionError('events'); }
    catch { markSectionError('events'); }
  }, []);
  const loadDocs = useCallback(async (toolId) => {
    try { const s = await toolRentalsApi.getSafetyDocuments(toolId); setDocs(s.documents || []); clearSectionError('docs'); }
    catch { markSectionError('docs'); }
  }, []);
  const loadChecklist = useCallback(async (toolId, cleaning) => {
    try { const c = await toolRentalsApi.getAvailabilityChecklist(toolId, cleaning); setChecklist(c); clearSectionError('checklist'); }
    catch { markSectionError('checklist'); }
  }, []);
  const loadRepeatRenters = useCallback(async () => {
    try { const r = await toolRentalsApi.getRepeatRenters(); setRepeatRenters(r.renters || []); clearSectionError('repeatRenters'); }
    catch { markSectionError('repeatRenters'); }
  }, []);

  const loadTool = useCallback((toolId) => {
    if (!toolId) { setEvents([]); setDocs([]); setChecklist(null); loadedToolRef.current = ''; return; }
    if (loadedToolRef.current !== String(toolId)) {
      loadedToolRef.current = String(toolId);
      setEvents([]); setDocs([]); setChecklist(null);
      setSectionErrors((prev) => ({ ...prev, events: false, docs: false, checklist: false }));
    }
    loadEvents(toolId); loadDocs(toolId); loadChecklist(toolId, false);
  }, [loadEvents, loadDocs, loadChecklist]);

  useEffect(() => { loadRepeatRenters(); setLoaded(true); }, [loadRepeatRenters]);

  useEffect(() => { if (selected) loadTool(selected); }, [selected, loadTool]);

  const tool = tools.find((x) => String(x.id) === String(selected));
  const isAvailable = tool?.is_available === true;

  const handleCreateEvent = async () => {
    if (!eventDraft.title.trim() || !eventDraft.date) {
      toast.error(t('toolRentals.maintenanceInvalid') || 'Give the maintenance a title and a date.');
      return;
    }
    try {
      await toolRentalsApi.createMaintenanceEvent(selected, {
        title: eventDraft.title.trim(), scheduled_date: eventDraft.date, notes: eventDraft.notes.trim() || undefined,
      });
      setEventDraft({ title: '', date: '', notes: '' });
      toast.success(t('toolRentals.maintenanceCreated') || 'Maintenance scheduled');
      loadTool(selected);
    } catch (err) {
      // G11S-B2: maintenance over a live booking is refused by name.
      if (err?.response?.data?.code === 'maintenance_booking_conflict') {
        toast.error(t('toolRentals.maintenanceBookingConflict'));
      } else {
        toast.error(t('toolRentals.maintenanceFailed'));
      }
    }
  };

  const handleCompleteEvent = async (event, withRepair) => {
    try {
      await toolRentalsApi.completeMaintenanceEvent(selected, event.id, {
        create_repair_record: withRepair,
        notes: withRepair ? (event.notes || 'Maintenance completed.') : undefined,
      });
      toast.success(t('toolRentals.maintenanceCompleted') || 'Maintenance completed');
      loadTool(selected);
    } catch (err) {
      toast.error(t('toolRentals.maintenanceFailed'));
    }
  };

  const handleCancelEvent = async (event) => {
    try {
      await toolRentalsApi.cancelMaintenanceEvent(selected, event.id);
      loadTool(selected);
    } catch (err) {
      toast.error(t('toolRentals.maintenanceFailed'));
    }
  };

  // G11-B15 (D-634): toggling the cleaning checkbox re-fetches the
  // checklist with that value. loadTool always fetches with
  // cleaning_confirmed=false, so the cleaning row showed "—" until the
  // flip was attempted; now the row reflects the checkbox live.
  const handleCleaningToggle = (checked) => {
    setCleaningConfirmed(checked);
    loadChecklist(selected, checked);
  };

  const handleUploadDoc = async () => {
    if (!docFile || !docTitle.trim()) {
      toast.error(t('toolRentals.safetyDocInvalid') || 'Choose a PDF or image file and give it a title.');
      return;
    }
    try {
      await toolRentalsApi.uploadSafetyDocument(selected, docFile, docTitle.trim());
      setDocFile(null);
      setDocTitle('');
      toast.success(t('toolRentals.safetyDocUploaded') || 'Safety document uploaded');
      loadTool(selected);
    } catch (err) {
      toast.error(t('toolRentals.safetyDocFailed'));
    }
  };

  // G11-B15 (D-634): a failed safety-doc delete used to swallow the
  // error and reload anyway, so the doc looked deleted until the next
  // refresh. Surface the failure and reload only on success.
  const handleDeleteDoc = async (docId) => {
    try {
      await toolRentalsApi.deleteSafetyDocument(selected, docId);
      loadTool(selected);
    } catch (err) {
      toast.error(t('toolRentals.safetyDocDeleteFailed'));
    }
  };

  const handleFlipAvailability = async () => {
    try {
      await toolRentalsApi.updateTool(selected, { is_available: true, cleaning_confirmed: cleaningConfirmed });
      toast.success(t('toolRentals.availabilityRestored') || 'Tool is available again');
      setCleaningConfirmed(false);
      loadTool(selected);
    } catch (err) {
      if (err?.response?.data?.code === 'availability_checklist_incomplete') {
        setChecklist(err.response.data.checks ? { checks: err.response.data.checks, complete: false } : checklist);
        toast.error(t('toolRentals.checklistIncomplete') || 'The return-to-availability checklist is not complete yet.');
      } else {
        toast.error(t('toolRentals.availabilityFailed'));
      }
    }
  };

  const handleFollowup = async (renter) => {
    const note = (followupDraft[renter.renter_id] || '').trim();
    if (!note) {
      toast.error(t('toolRentals.followupNoteRequired') || 'Write a follow-up note first.');
      return;
    }
    try {
      await toolRentalsApi.recordRenterFollowup({ renter_id: renter.renter_id, note });
      setFollowupDraft((prev) => ({ ...prev, [renter.renter_id]: '' }));
      toast.success(t('toolRentals.followupRecorded') || 'Follow-up recorded');
      await loadRepeatRenters();
    } catch (err) {
      toast.error(t('toolRentals.followupFailed'));
    }
  };

  if (!loaded) return null;

  return (
    <section className="rounded-xl border tool-maintain-panel">
      <header className="px-5 pt-4 pb-2">
        <h3 className="text-sm font-semibold">{t('toolRentals.maintainTitle') || 'Maintain & review'}</h3>
        <p className="text-[11px] tool-maintain-muted">
          {t('toolRentals.maintainSubtitle') || 'Maintenance schedule, safety documents, return-to-availability checks, and repeat renters.'}
        </p>
      </header>
      <div className="px-5 pb-5 flex flex-col gap-5">
        <div>
          <label htmlFor={`${id}-tool`}>{t('toolRentals.maintainChooseTool') || 'Tool'}</label>
          <select id={`${id}-tool`} value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">{t('toolRentals.maintainChooseToolOption') || 'Choose a tool'}</option>
            {tools.map((x) => <option key={x.id} value={x.id}>{x.name || x.title}</option>)}
          </select>
        </div>

        {selected && (
          <>
            <div>
              <h4 className="text-sm font-semibold">{t('toolRentals.maintenanceTitle') || 'Maintenance calendar'}</h4>
              {sectionErrors.events && <SectionLoadError compact onRetry={() => loadEvents(selected)} />}
              {events.length === 0 && !sectionErrors.events ? (
                <p className="text-[11px] tool-maintain-muted">{t('toolRentals.maintenanceEmpty') || 'No maintenance scheduled yet.'}</p>
              ) : (
                <ul className="divide-y">
                  {events.map((event) => (
                    <li key={event.id} className="py-2 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium">{event.title}</div>
                        <div className="text-[11px] tool-maintain-muted">
                          {formatDate(event.scheduled_date)} · {t(`toolRentals.maintenanceStatus_${event.status}`) || event.status}
                          {event.notes ? ` · ${event.notes}` : ''}
                        </div>
                      </div>
                      {event.status === 'scheduled' && (
                        <div className="flex gap-2">
                          <button type="button" onClick={() => handleCompleteEvent(event, false)} className="text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold" data-track="ui.e3cded4fbe.1">
                            {t('toolRentals.maintenanceComplete') || 'Mark done'}
                          </button>
                          <button type="button" onClick={() => handleCompleteEvent(event, true)} className="text-xs px-2.5 py-1.5 rounded-md border font-semibold" data-track="ui.e3cded4fbe.2">
                            {t('toolRentals.maintenanceCompleteRepair') || 'Done + repair record'}
                          </button>
                          <button type="button" onClick={() => handleCancelEvent(event)} className="text-xs px-2.5 py-1.5 rounded-md border font-semibold" data-track="ui.e3cded4fbe.3">
                            {t('common.cancel') || 'Cancel'}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2 flex-wrap mt-2">
                <input type="text" maxLength={200} placeholder={t('toolRentals.maintenanceTitlePlaceholder') || 'What needs doing?'} value={eventDraft.title} onChange={(e) => setEventDraft((prev) => ({ ...prev, title: e.target.value }))} />
                <input type="date" value={eventDraft.date} onChange={(e) => setEventDraft((prev) => ({ ...prev, date: e.target.value }))} />
                <input type="text" maxLength={2000} placeholder={t('toolRentals.maintenanceNotesPlaceholder') || 'Notes (optional)'} value={eventDraft.notes} onChange={(e) => setEventDraft((prev) => ({ ...prev, notes: e.target.value }))} />
                <button type="button" onClick={handleCreateEvent} className="text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold" data-track="ui.e3cded4fbe.4">
                  {t('toolRentals.maintenanceSchedule') || 'Schedule maintenance'}
                </button>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold">{t('toolRentals.safetyDocsTitle') || 'Safety documentation'}</h4>
              {sectionErrors.docs && <SectionLoadError compact onRetry={() => loadDocs(selected)} />}
              {docs.length === 0 && !sectionErrors.docs ? (
                <p className="text-[11px] tool-maintain-muted">{t('toolRentals.safetyDocsEmpty') || 'No safety documents uploaded yet. Renters see these on the listing.'}</p>
              ) : (
                <ul>
                  {docs.map((doc) => (
                    <li key={doc.id} className="py-1 flex items-center justify-between gap-3">
                      <a href={doc.file_url} target="_blank" rel="noreferrer" className="text-sm text-fg-orange-muted hover:text-fg-orange" data-track="ui.e3cded4fbe.5">{doc.title}</a>
                      <button type="button" onClick={() => handleDeleteDoc(doc.id)} className="text-xs px-2 py-1 rounded-md border" data-track="ui.e3cded4fbe.6">
                        {t('common.delete') || 'Delete'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2 flex-wrap mt-2">
                <input type="text" maxLength={200} placeholder={t('toolRentals.safetyDocTitlePlaceholder') || 'Document title'} value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
                <input type="file" accept="application/pdf,image/*" onChange={(e) => setDocFile(e.target.files?.[0] || null)} />
                <button type="button" disabled={!docFile || !docTitle.trim()} onClick={handleUploadDoc} className="text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold" data-track="ui.e3cded4fbe.7">
                  {t('toolRentals.safetyDocUpload') || 'Upload safety document'}
                </button>
              </div>
            </div>

            {!isAvailable && (checklist || sectionErrors.checklist) && (
              <div>
                <h4 className="text-sm font-semibold">{t('toolRentals.checklistTitle') || 'Return to availability'}</h4>
                {sectionErrors.checklist && <SectionLoadError compact onRetry={() => loadChecklist(selected, cleaningConfirmed)} />}
                <ul className="mt-1 space-y-0.5 text-[11px]">
                  {Object.keys(CHECKLIST_LABELS).map((key) => (
                    <li key={key} className="flex items-center gap-1.5">
                      <span aria-hidden="true">{checklist?.checks?.[key] ? '✓' : '—'}</span>
                      <span>{t(CHECKLIST_LABELS[key])}</span>
                    </li>
                  ))}
                </ul>
                <label className="flex items-center gap-2 mt-2 text-sm">
                  <input type="checkbox" checked={cleaningConfirmed} onChange={(e) => handleCleaningToggle(e.target.checked)} data-track="ui.e3cded4fbe.8" />
                  {t('toolRentals.checklistCleaningConfirm') || 'I confirm the tool is cleaned and ready.'}
                </label>
                <button
                  type="button"
                  disabled={Boolean(sectionErrors.checklist)}
                  onClick={handleFlipAvailability}
                  className="mt-2 text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold" data-track="ui.e3cded4fbe.9"
                >
                  {t('toolRentals.checklistRestore') || 'Make available again'}
                </button>
              </div>
            )}
          </>
        )}

        <div>
          <h4 className="text-sm font-semibold">{t('toolRentals.repeatRentersTitle') || 'Repeat renters'}</h4>
          {sectionErrors.repeatRenters && <SectionLoadError compact onRetry={loadRepeatRenters} />}
          {repeatRenters.length === 0 && !sectionErrors.repeatRenters ? (
            <p className="text-[11px] tool-maintain-muted">{t('toolRentals.repeatRentersEmpty') || 'No renter has completed two rentals with you yet.'}</p>
          ) : (
            <ul className="divide-y">
              {repeatRenters.map((renter) => (
                <li key={renter.renter_id} className="py-3">
                  <div className="text-sm font-medium">
                    {renter.first_name} {renter.last_name} · {t('toolRentals.repeatRentersCount', { count: renter.completed_bookings }) || `${renter.completed_bookings} completed rentals`}
                  </div>
                  {(renter.followups || []).map((f) => (
                    <p key={f.id} className="text-[11px] tool-maintain-muted">
                      {formatDate(f.created_at)} · {f.note}
                    </p>
                  ))}
                  <div className="flex gap-2 flex-wrap mt-2">
                    <input
                      type="text" maxLength={2000}
                      placeholder={t('toolRentals.followupPlaceholder') || 'Follow-up note'}
                      value={followupDraft[renter.renter_id] || ''}
                      onChange={(e) => setFollowupDraft((prev) => ({ ...prev, [renter.renter_id]: e.target.value }))}
                    />
                    <button type="button" onClick={() => handleFollowup(renter)} className="text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold" data-track="ui.e3cded4fbe.10">
                      {t('toolRentals.followupRecord') || 'Record follow-up'}
                    </button>
                    <Link to={`/messages?helperId=${encodeURIComponent(renter.renter_id)}`} className="text-xs px-2.5 py-1.5 rounded-md border font-semibold">
                      {t('toolRentals.followupMessage') || 'Message renter'}
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

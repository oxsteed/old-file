import './MerchantToolPanels.css';
import './MerchantHubAcceptance.css';
import { currentAuthEpoch,isCurrentAuthEpoch } from '../../api/authSessionEpoch';
// Local Food Directory — Operations panels (Phase 2): Checklists + SOP library.
// Mounted inside FoodMerchantPage's Operations tab. Talks to /api/restaurants.
//
// Management actions (create/edit templates, author SOPs) are owner/manager
// only; the backend enforces this and returns 403, which we surface as a toast.
// Running a checklist + checking off tasks is open to any active staff member.

import { useOperationStore, OperationStorePicker, requestIdentity, localDate } from './restaurantOperationsContext';
import React, { useCallback, useEffect, useState, useRef } from 'react';
import toast from 'react-hot-toast';
import {
  listChecklists, createChecklist, deleteChecklist,
  addChecklistTask, deleteChecklistTask,
  startChecklistRun, listChecklistRuns, getChecklistRun,
  listSops, createSop, updateSop, deleteSop,
  listInventoryItems, createInventoryItem, deleteInventoryItem,
  listStorageAreas, listTemperatureLogs, recordTemperatureLog,
  linkTemperatureCorrectiveAction, listCorrectiveActions,
} from '../../api/restaurants';
import {
  toggleRunItemOffline, completeChecklistRunOffline, adjustInventoryItemOffline,
} from '../../api/restaurantsOffline';
import { ConfirmDialog } from './foodShared';
import SectionLoadError from '../../components/SectionLoadError';

// D-3150: translated fallback only; raw server English never renders.
function apiErr(_err, fallback) {
  return fallback;
}

const CHECKLIST_TYPES = ['opening', 'closing', 'cleaning', 'food_safety', 'custom'];
const SOP_CATEGORIES = ['general', 'kitchen', 'front_of_house', 'cleaning', 'food_safety', 'opening', 'closing', 'safety'];
const INVENTORY_CATEGORIES = ['general', 'produce', 'meat', 'dairy', 'dry_goods', 'frozen', 'beverage', 'packaging', 'cleaning'];

function fmtQty(q) {
  if(q==null || q==='' || !Number.isFinite(Number(q)))return '—';
  const n = Number(q);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

// Sensible starter tasks so a new checklist isn't empty (owner edits after).
const SEED_TASKS = {
  opening: ['Unlock and disarm', 'Turn on equipment', 'Check fridge/freezer temps', 'Stock stations', 'Count opening cash'],
  closing: ['Clean all surfaces', 'Store food properly', 'Turn off equipment', 'Count closing cash', 'Lock up and arm'],
  cleaning: ['Wipe prep surfaces', 'Sweep and mop floors', 'Empty trash', 'Sanitize high-touch areas', 'Clean restrooms'],
  food_safety: ['Log fridge temps', 'Log freezer temps', 'Check use-by dates', 'Verify handwashing supplies', 'Sanitizer concentration check'],
  custom: [],
};

// ── Checklists ────────────────────────────────────────────────────────────────
function OpsScopedStore({Component,...props}) {
  const selection=useOperationStore(props.restaurant);
  const startKeys=useRef({});
  const [busy,setBusy]=useState(false);
  return <div className="merchant-tool merchant-hub-acceptance merchant-hub-store-selection">
    <OperationStorePicker t={props.t} selection={{...selection,loading:selection.loading || busy}}/>
    {!selection.loading && !selection.error && selection.store && <Component key={selection.locationId} {...props} selection={selection} startKeys={startKeys} onScopeBusy={setBusy}/>}
  </div>;
}
const scopeKey=(restaurant,staffMode)=>`${restaurant.id}:${restaurant.selected_location_id || ''}:${restaurant.effective_role || ''}:${staffMode || false}:${currentAuthEpoch()}`;
function useOpsScope() {
  const epoch=currentAuthEpoch(), alive=useRef(true), seq=useRef(0), lock=useRef(false);
  const current=()=>alive.current && isCurrentAuthEpoch(epoch);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;seq.current++;};},[]);
  return {current,seq,lock};
}
export function ChecklistsPanel(props) {
  return <OpsScopedStore key={scopeKey(props.restaurant,props.staffMode)} Component={ChecklistWorkspace} {...props}/>;
}
function ChecklistWorkspace({ t, restaurant, bare, onStats, staffMode = false,selection,startKeys,onScopeBusy }) {
  const {current,seq,lock}=useOpsScope();
  const [starting,setStarting]=useState(false);
  const restaurantId = restaurant.id;
  const [checklists, setChecklists] = useState([]);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeRun, setActiveRun] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    if(!current())return;
    const token=++seq.current;
    setLoading(true);
    setLoadError(false);
    Promise.all([
      listChecklists(restaurantId),
      listChecklistRuns(restaurantId, { limit: 15,locationId:selection.locationId||undefined }),
    ])
      .then(([cl, rn]) => {
        if(!current()||token!==seq.current)return;
        if(!Array.isArray(cl)||!Array.isArray(rn))throw new Error('Invalid checklist response');
        setChecklists(cl);
        setRuns(rn);
        onStats?.({ checklists: cl.length, runs: rn.length });
      })
      .catch((err) => { if(current()&&token===seq.current){setLoadError(true);setChecklists([]);setRuns([]);onStats?.({checklists:null,runs:null});} })
      .finally(() => {if(current()&&token===seq.current)setLoading(false);});
  }, [restaurantId, t, onStats, selection.locationId]);
  useEffect(() => {load();return()=>{seq.current++;};}, [load]);

  const start = async (checklistId) => {
    if(!current()||lock.current||loading||loadError||!selection.store)return;
    lock.current=true;setStarting(true);onScopeBusy(true);
    try {
      const run = await startChecklistRun(restaurantId, checklistId, {locationId:Number(selection.locationId),idempotencyKey:startKeys.current[`${selection.locationId}:${checklistId}`] || (startKeys.current[`${selection.locationId}:${checklistId}`]=requestIdentity())});
      if(current())setActiveRun(run);
    } catch (err) {
      if(current()){toast.error(apiErr(err, t('restaurants.ops.checklists.startError', 'Could not start checklist')));onScopeBusy(false);}
    } finally {lock.current=false;if(current())setStarting(false);}
  };

  const remove = async (checklistId) => {
    if(!current()||lock.current||loading||loadError)return;lock.current=true;
    try {
      await deleteChecklist(restaurantId, checklistId);
      setConfirmDelete(null);
      if(current())load();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToDelete', 'Failed to delete')));
    } finally {lock.current=false;}
  };

  if (loading) return <div className="fd-empty" role="status">{t('food.common.loading', 'Loading…')}</div>;
  if(loadError)return <div className="merchant-hub-error" role="alert">{t('restaurants.ops.shared.loadError')}<button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.52793f2559.34">{t('restaurants.ops.shared.retry')}</button></div>;

  return (
    <div className="merchant-tool merchant-tool--checklists">
      {loadError && <p role="alert">{t('restaurants.ops.shared.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={load} data-track="ui.52793f2559.29">{t('restaurants.ops.shared.retry')}</button></p>}
      {activeRun && (
        <RunModal
          t={t}
          restaurantId={restaurantId}
          run={activeRun}
          onClose={() => { onScopeBusy(false);delete startKeys.current[`${selection.locationId}:${activeRun.checklist_id}`];setActiveRun(null); load(); }}
        />
      )}

      <div className={`fd-ops-toolbar${bare ? ' fd-ops-toolbar--end' : ''}`}>
        {!bare && <h3 className="fd-ops-panel-title">{t('restaurants.ops.checklists.title', 'Checklists')}</h3>}
        {!staffMode && (
          <button type="button" className="fd-btn fd-btn-sm" onClick={() => setShowCreate((s) => !s)} data-track="ui.52793f2559.1">
            {showCreate ? t('food.common.back', 'Back') : t('restaurants.ops.checklists.newChecklist', 'New checklist')}
          </button>
        )}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={t('restaurants.ops.shared.archiveConfirm')}
          confirmLabel={t('restaurants.ops.shared.archive')}
          cancelLabel={t('food.common.cancel')}
          onConfirm={() => remove(confirmDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {showCreate && (
        <NewChecklistForm
          t={t}
          onCancel={() => setShowCreate(false)}
          onCreate={async (payload) => {
            try {
              await createChecklist(restaurantId, payload);
              setShowCreate(false);
              if(current())load();
            } catch (err) {
              toast.error(apiErr(err, t('restaurants.ops.checklists.createError', 'Could not create checklist')));
            }
          }}
        />
      )}

      {!loadError && checklists.length === 0 && !showCreate && (
        <div className="fd-empty">{t('restaurants.ops.checklists.empty', 'No checklists yet. Create your first opening or closing checklist.')}</div>
      )}

      <div className="fd-ops-checklists-grid">
        {checklists.map((c) => (
          <div key={c.id} className="fd-ops-checklist-card">
            <div className="fd-ops-checklist-top">
              <h4>{c.name}</h4>
              <span className="fd-tag">{t(`restaurants.ops.checklists.type.${c.checklist_type}`, c.checklist_type)}</span>
            </div>
            <p className="fd-card-meta">
              {t('restaurants.ops.checklists.taskCount', '{{count}} tasks', { count: (c.tasks || []).length })}
            </p>
            <div className="fd-ops-checklist-actions">
              <button type="button" className="fd-btn fd-btn-sm" disabled={starting || !selection.locationId || !c.is_active || (c.tasks || []).filter(task=>task.is_active!==false).length===0} onClick={() => start(c.id)} data-track="ui.52793f2559.2">
                {t('restaurants.ops.checklists.start', 'Start')}
              </button>
              {!staffMode && (
                <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setConfirmDelete(c)} data-track="ui.52793f2559.3">
                  {t('restaurants.ops.shared.archive', 'Delete')}
                </button>
              )}
            </div>
            {!staffMode && <ManageTasks t={t} restaurantId={restaurantId} checklist={c} onChanged={load} />}
          </div>
        ))}
      </div>

      <h3 className="fd-ops-subhead">{t('restaurants.ops.checklists.history', 'Recent runs')}</h3>
      {runs.length === 0 && !loadError ? (
        <p className="fd-card-meta">{t('restaurants.ops.checklists.noRuns', 'No completed runs yet.')}</p>
      ) : (
        <div className="fd-ops-run-list">
          {runs.map((r) => (
            <div key={r.id} className="fd-ops-run-row">
              <span>{r.checklist_name}</span>
              <span className="fd-card-meta">
                {r.completed_tasks}/{r.total_tasks} · {t(`restaurants.ops.checklists.runStatus.${r.status}`, r.status)} · {new Date(r.started_at).toLocaleDateString()}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewChecklistForm({ t, onCreate, onCancel }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('opening');
  const [seed, setSeed] = useState(true);
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    const tasks = seed ? (SEED_TASKS[type] || []).map((label) => ({ label })) : [];
    await onCreate({ name: name.trim(), checklistType: type, tasks });
    setSaving(false);
  };

  return (
    <form onSubmit={submit} className="fd-ops-form" data-track="ui.52793f2559.4">
      <div className="fd-settings-field-grid">
        <div className="fd-field">
          <label htmlFor="cl-name">{t('restaurants.ops.checklists.nameLabel', 'Checklist name')}</label>
          <input id="cl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('restaurants.ops.checklists.namePlaceholder', 'e.g. Morning opening')} />
        </div>
        <div className="fd-field">
          <label htmlFor="cl-type">{t('restaurants.ops.checklists.typeLabel', 'Type')}</label>
          <select id="cl-type" value={type} onChange={(e) => setType(e.target.value)}>
            {CHECKLIST_TYPES.map((ct) => (
              <option key={ct} value={ct}>{t(`restaurants.ops.checklists.type.${ct}`, ct)}</option>
            ))}
          </select>
        </div>
      </div>
      <label className="fd-ops-check">
        <input type="checkbox" checked={seed} onChange={(e) => setSeed(e.target.checked)} data-track="ui.52793f2559.5" />
        {t('restaurants.ops.checklists.seedTasks', 'Add suggested starter tasks')}
      </label>
      <div className="fd-settings-actions">
        <button type="submit" className="fd-btn fd-btn-sm" disabled={saving || !name.trim()} data-track="ui.52793f2559.6">
          {t('food.common.save', 'Save')}
        </button>
        <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={onCancel} data-track="ui.52793f2559.7">
          {t('food.common.back', 'Back')}
        </button>
      </div>
    </form>
  );
}

function ManageTasks({ t, restaurantId, checklist, onChanged }) {
  const [open, setOpen] = useState(false);
  const [newTask, setNewTask] = useState('');

  const add = async () => {
    if (!newTask.trim()) return;
    try {
      await addChecklistTask(restaurantId, checklist.id, { label: newTask.trim() });
      setNewTask('');
      onChanged();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToUpdate', 'Failed to update')));
    }
  };
  const removeTask = async (taskId) => {
    try {
      await deleteChecklistTask(restaurantId, checklist.id, taskId);
      onChanged();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToDelete', 'Failed to delete')));
    }
  };

  return (
    <div className="fd-ops-tasks">
      <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setOpen((o) => !o)} data-track="ui.52793f2559.8">
        {open ? t('food.common.back', 'Hide') : t('restaurants.ops.checklists.manageTasks', 'Tasks')}
      </button>
      {open && (
        <div className="fd-ops-tasks-open">
          <ul className="fd-ops-task-list">
            {(checklist.tasks || []).map((tk) => (
              <li key={tk.id} className="fd-ops-task-row">
                <span>{tk.label}</span>
                <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => removeTask(tk.id)} aria-label={t('common.delete', 'Delete')} data-track="ui.52793f2559.9">×</button>
              </li>
            ))}
          </ul>
          <div className="fd-ops-task-add">
            <input aria-label={t('restaurants.ops.checklists.taskPlaceholder', 'Add a task…')} value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder={t('restaurants.ops.checklists.taskPlaceholder', 'Add a task…')} />
            <button type="button" className="fd-btn fd-btn-sm" onClick={add} disabled={!newTask.trim()} data-track="ui.52793f2559.10">{t('common.add', 'Add')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

// The existing dialogs stay in their current workflow; manage focus locally
// so keyboard users can enter, exit, and return to the invoking action.
function useOperationsDialog(initialSelector) {
  const ref = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    (ref.current?.querySelector(initialSelector) || ref.current)?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [initialSelector]);
  return ref;
}

function trapOperationsDialog(event, onClose) {
  if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
  if (event.key !== 'Tab') return;
  const elements = Array.from(event.currentTarget.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')).filter((el) => el.getClientRects().length > 0);
  const first = elements[0], last = elements.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}

function RunModal({ t, restaurantId, run: initialRun, onClose }) {
  const dialogRef = useOperationsDialog('button');
  const [run, setRun] = useState(initialRun);
  const [busy, setBusy] = useState(false);

  const toggle = async (item) => {
    setBusy(true);
    try {
      const updated = await toggleRunItemOffline(restaurantId, run.id, item.id, { isDone: !item.is_done });
      if (updated && updated.queued) {
        // Offline: flip locally so the floor keeps moving; the change syncs
        // when connectivity returns.
        setRun((prev) => ({
          ...prev,
          items: (prev.items || []).map((i) =>
            i.id === item.id ? { ...i, is_done: !item.is_done, pendingSync: true } : i
          ),
        }));
        toast.success(t('restaurants.ops.offline.queued', 'Saved offline. Will sync when back online.'));
      } else {
        setRun(updated);
      }
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToUpdate', 'Failed to update')));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      const result = await completeChecklistRunOffline(restaurantId, run.id);
      if (result && result.queued) {
        toast.success(t('restaurants.ops.offline.queued', 'Saved offline. Will sync when back online.'));
      } else {
        toast.success(t('restaurants.ops.checklists.runCompleted', 'Checklist completed'));
      }
      onClose();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToUpdate', 'Failed to update')));
    } finally {
      setBusy(false);
    }
  };

  const done = (run.items || []).filter((i) => i.is_done).length;
  const total = (run.items || []).length;

  return (
    <div
      ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true"
      aria-label={t('restaurants.ops.checklists.runningTitle', 'Running checklist')}
      className="fd-ops-modal-overlay merchant-tool-modal"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => trapOperationsDialog(e, onClose)}
    >
      <div className="fd-ops-modal">
        <div className="fd-ops-modal-head">
          <h3>{t('restaurants.ops.checklists.runningTitle', 'Running checklist')}</h3>
          <span className="fd-tag">{done}/{total}</span>
        </div>
        <ul className="fd-ops-run-items">
          {(run.items || []).map((item) => (
            <li key={item.id} className="fd-ops-run-item">
              <label>
                <input type="checkbox" checked={item.is_done} disabled={busy||run.status!=='in_progress'} onChange={() => toggle(item)} data-track="ui.52793f2559.11" />
                <span className={item.is_done ? 'fd-ops-run-item--done' : ''}>{item.label}</span>
                {item.instructions&&<small className="fd-card-meta">{item.instructions}</small>}
              </label>
            </li>
          ))}
        </ul>
        <div className="fd-ops-modal-actions">
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={onClose} data-track="ui.52793f2559.12">{t('food.common.back', 'Close')}</button>
          <button type="button" className="fd-btn fd-btn-sm" onClick={finish} disabled={busy} data-track="ui.52793f2559.13">
            {t('restaurants.ops.checklists.markComplete', 'Mark complete')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── SOP library ─────────────────────────────────────────────────────────────
export function SopsPanel(props) {return <SopWorkspace key={scopeKey(props.restaurant,props.staffMode)} {...props}/>;}
function SopWorkspace({ t, restaurant, bare, onStats, staffMode = false }) {
  const {current,seq,lock}=useOpsScope();
  const restaurantId = restaurant.id;
  const [sops, setSops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // null | 'new' | sop object
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    if(!current())return;const token=++seq.current;
    setLoading(true);
    setLoadError(false);
    listSops(restaurantId)
      .then((sops) => {if(!current()||token!==seq.current)return;if(!Array.isArray(sops))throw new Error('Invalid SOP response');setSops(sops); onStats?.({ sops: sops.length }); })
      .catch(()=>{if(current()&&token===seq.current){setSops([]);setLoadError(true);onStats?.({sops:null});}})
      .finally(()=>{if(current()&&token===seq.current)setLoading(false);});
  }, [restaurantId, t, onStats]);
  useEffect(() => {load();return()=>{seq.current++;};}, [load]);

  const save = async (payload, sopId) => {
    if(!current()||lock.current||loading||loadError)return;lock.current=true;
    try {
      if (sopId) await updateSop(restaurantId, sopId, payload);
      else await createSop(restaurantId, payload);
      setEditing(null);
      if(current())load();
    } catch (err) {
      toast.error(apiErr(err, t('restaurants.ops.sops.saveError', 'Could not save SOP')));
    } finally {lock.current=false;}
  };
  const remove = async (sopId) => {
    if(!current()||lock.current||loading||loadError)return;lock.current=true;
    try {
      await deleteSop(restaurantId, sopId);
      setConfirmDelete(null);
      if(current())load();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToDelete', 'Failed to delete')));
    } finally {lock.current=false;}
  };

  if (loading) return <div className="fd-empty" role="status">{t('food.common.loading', 'Loading…')}</div>;
  if(loadError)return <div className="merchant-hub-error" role="alert">{t('restaurants.ops.shared.loadError')}<button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.52793f2559.35">{t('restaurants.ops.shared.retry')}</button></div>;

  if (editing) {
    return <SopForm t={t} sop={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onSave={save} />;
  }

  return (
    <div className="merchant-tool merchant-tool--sops">
      <div className={`fd-ops-toolbar${bare ? ' fd-ops-toolbar--end' : ''}`}>
        {!bare && <h3 className="fd-ops-panel-title">{t('restaurants.ops.sops.title', 'SOP library')}</h3>}
        {!staffMode && (
          <button type="button" className="fd-btn fd-btn-sm" onClick={() => setEditing('new')} data-track="ui.52793f2559.14">
            {t('restaurants.ops.sops.newSop', 'New SOP')}
          </button>
        )}
      </div>
      {loadError && <p role="alert">{t('restaurants.ops.shared.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={load} data-track="ui.52793f2559.30">{t('restaurants.ops.shared.retry')}</button></p>}
      {confirmDelete && (
        <ConfirmDialog
          title={t('restaurants.ops.shared.archiveConfirm')}
          confirmLabel={t('restaurants.ops.shared.archive')}
          cancelLabel={t('food.common.cancel')}
          onConfirm={() => remove(confirmDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
      {sops.length === 0 && !loadError ? (
        <div className="fd-empty">{t('restaurants.ops.sops.empty', 'No SOPs yet. Document how your team does things.')}</div>
      ) : (
        <div className="fd-ops-sop-list">
          {sops.map((s) => (
            <div key={s.id} className="fd-ops-sop-card">
              <div className="fd-ops-sop-top">
                <div>
                  <strong>{s.title}</strong>
                  <span className="fd-tag fd-ops-sop-tag">{t(`restaurants.ops.sops.category.${s.category}`, s.category)}</span>
                </div>
                {!staffMode && (
                  <div className="fd-ops-sop-actions">
                    <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setEditing(s)} data-track="ui.52793f2559.15">{t('common.edit', 'Edit')}</button>
                    <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setConfirmDelete(s)} data-track="ui.52793f2559.16">{t('restaurants.ops.shared.archive', 'Delete')}</button>
                  </div>
                )}
              </div>
              {s.body && <p className="fd-card-meta fd-ops-sop-body">{s.body}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SopForm({ t, sop, onSave, onCancel }) {
  const [title, setTitle] = useState(sop?.title || '');
  const [category, setCategory] = useState(sop?.category || 'general');
  const [body, setBody] = useState(sop?.body || '');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    await onSave({ title: title.trim(), category, body }, sop?.id);
    setSaving(false);
  };

  return (
    <form onSubmit={submit} className="fd-ops-form" data-track="ui.52793f2559.17">
      <h3 className="fd-ops-form-title">{sop ? t('restaurants.ops.sops.editTitle', 'Edit SOP') : t('restaurants.ops.sops.newSop', 'New SOP')}</h3>
      <div className="fd-settings-field-grid">
        <div className="fd-field">
          <label htmlFor="sop-title">{t('restaurants.ops.sops.titleLabel', 'Title')}</label>
          <input id="sop-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="fd-field">
          <label htmlFor="sop-cat">{t('restaurants.ops.sops.categoryLabel', 'Category')}</label>
          <select id="sop-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
            {SOP_CATEGORIES.map((c) => (
              <option key={c} value={c}>{t(`restaurants.ops.sops.category.${c}`, c)}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="fd-field">
        <label htmlFor="sop-body">{t('restaurants.ops.sops.bodyLabel', 'Procedure')}</label>
        <textarea id="sop-body" rows={8} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('restaurants.ops.sops.bodyPlaceholder', 'Step-by-step instructions…')} />
      </div>
      <div className="fd-settings-actions">
        <button type="submit" className="fd-btn fd-btn-sm" disabled={saving || !title.trim()} data-track="ui.52793f2559.18">{t('food.common.save', 'Save')}</button>
        <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={onCancel} data-track="ui.52793f2559.19">{t('food.common.back', 'Back')}</button>
      </div>
    </form>
  );
}

// ── Inventory ─────────────────────────────────────────────────────────────────
export function InventoryPanel(props) {return <InventoryWorkspace key={scopeKey(props.restaurant)} {...props}/>;}
function InventoryWorkspace({ t, restaurant, bare, onStats }) {
  const {current,seq,lock}=useOpsScope();
  const restaurantId = restaurant.id;
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [adjusting, setAdjusting] = useState(null); // item being adjusted

  const load = useCallback(() => {
    if(!current())return;const token=++seq.current;
    setLoading(true);
    setLoadError(false);
    listInventoryItems(restaurantId)
      .then((items) => {
        if(!current()||token!==seq.current)return;if(!Array.isArray(items))throw new Error('Invalid inventory response');
        setItems(items);
        onStats?.({ items: items.length, lowStock: items.filter((i) => i.is_low).length });
      })
      .catch(()=>{if(current()&&token===seq.current){setItems([]);setLoadError(true);onStats?.({items:null,lowStock:null});}})
      .finally(()=>{if(current()&&token===seq.current)setLoading(false);});
  }, [restaurantId, t, onStats]);
  useEffect(() => {load();return()=>{seq.current++;};}, [load]);

  const create = async (payload) => {
    if(!current()||lock.current||loading||loadError)return;lock.current=true;
    try {
      await createInventoryItem(restaurantId, payload);
      setShowCreate(false);
      if(current())load();
    } catch (err) {
      toast.error(apiErr(err, t('restaurants.ops.inventory.saveError', 'Could not save item')));
    } finally {lock.current=false;}
  };
  const remove = async (itemId) => {
    if (!current()||lock.current||loading||loadError||!window.confirm(t('restaurants.ops.inventory.confirmDelete', 'Delete this item?'))) return;
    lock.current=true;try {
      await deleteInventoryItem(restaurantId, itemId);
      if(current())load();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToDelete', 'Failed to delete')));
    } finally {lock.current=false;}
  };
  const applyAdjust = async (itemId, payload) => {
    if(!current()||lock.current||loading||loadError)return;lock.current=true;
    try {
      const result = await adjustInventoryItemOffline(restaurantId, itemId, payload);
      setAdjusting(null);
      if (result && result.queued) {
        toast.success(t('restaurants.ops.offline.queued', 'Saved offline. Will sync when back online.'));
      }
      if(current())load();
    } catch (err) {
      toast.error(apiErr(err, t('common.failedToUpdate', 'Failed to update')));
    } finally {lock.current=false;}
  };

  if (loading) return <div className="fd-empty" role="status">{t('food.common.loading', 'Loading…')}</div>;
  if(loadError)return <div className="merchant-hub-error" role="alert">{t('restaurants.ops.shared.loadError')}<button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.52793f2559.36">{t('restaurants.ops.shared.retry')}</button></div>;

  const lowCount = items.filter((i) => i.is_low).length;

  return (
    <div className="merchant-tool merchant-tool--inventory">
      {adjusting && (
        <AdjustModal t={t} item={adjusting} onClose={() => setAdjusting(null)} onApply={applyAdjust} />
      )}

      <div className={`fd-ops-toolbar${bare ? ' fd-ops-toolbar--end' : ''}`}>
        {!bare && <h3 className="fd-ops-panel-title">{t('restaurants.ops.inventory.title', 'Inventory')}</h3>}
        <button type="button" className="fd-btn fd-btn-sm" onClick={() => setShowCreate((s) => !s)} data-track="ui.52793f2559.20">
          {showCreate ? t('food.common.back', 'Back') : t('restaurants.ops.inventory.newItem', 'New item')}
        </button>
      </div>

      {loadError && <p role="alert">{t('restaurants.ops.shared.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={load} data-track="ui.52793f2559.31">{t('restaurants.ops.shared.retry')}</button></p>}

      {lowCount > 0 && (
        <p className="fd-ops-notice fd-ops-notice--warn">
          {t('restaurants.ops.inventory.lowStockAlert', '{{count}} item(s) at or below their low-stock threshold.', { count: lowCount })}
        </p>
      )}

      {showCreate && <NewItemForm t={t} onCancel={() => setShowCreate(false)} onCreate={create} />}

      {items.length === 0 && !showCreate && !loadError ? (
        <div className="fd-empty">{t('restaurants.ops.inventory.empty', 'No inventory items yet. Add your key ingredients and supplies.')}</div>
      ) : (
        <div className="fd-ops-inventory-list">
          {items.map((it) => (
            <div
              key={it.id}
              className={`fd-ops-inventory-row${it.is_low ? ' fd-ops-inventory-row--low' : ''}`}
            >
              <div className="fd-ops-inventory-main">
                <strong>{it.name}</strong>{' '}
                <span className="fd-tag">{t(`restaurants.ops.inventory.category.${it.category}`, it.category)}</span>
                {it.is_low && <span className="fd-tag fd-ops-low-tag">{t('restaurants.ops.inventory.low', 'Low')}</span>}
              </div>
              <div className="fd-ops-inventory-actions">
                <span className="fd-card-meta">{fmtQty(it.quantity)} {it.unit}</span>
                <button type="button" className="fd-btn fd-btn-sm" onClick={() => setAdjusting(it)} data-track="ui.52793f2559.21">{t('restaurants.ops.inventory.adjust', 'Adjust')}</button>
                <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => remove(it.id)} aria-label={t('common.delete', 'Delete')} data-track="ui.52793f2559.22">×</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewItemForm({ t, onCreate, onCancel }) {
  const [form, setForm] = useState({ name: '', category: 'general', unit: 'ea', quantity: '0', lowStockThreshold: '0' });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    await onCreate({
      name: form.name.trim(), category: form.category, unit: form.unit.trim() || 'ea',
      quantity: Number(form.quantity) || 0, lowStockThreshold: Number(form.lowStockThreshold) || 0,
    });
    setSaving(false);
  };

  return (
    <form onSubmit={submit} className="fd-ops-form" data-track="ui.52793f2559.23">
      <div className="fd-settings-field-grid">
        <div className="fd-field">
          <label htmlFor="inv-name">{t('restaurants.ops.inventory.nameLabel', 'Item name')}</label>
          <input id="inv-name" value={form.name} onChange={set('name')} placeholder={t('restaurants.ops.inventory.namePlaceholder', 'e.g. Tomatoes')} />
        </div>
        <div className="fd-field">
          <label htmlFor="inv-cat">{t('restaurants.ops.inventory.categoryLabel', 'Category')}</label>
          <select id="inv-cat" value={form.category} onChange={set('category')}>
            {INVENTORY_CATEGORIES.map((c) => <option key={c} value={c}>{t(`restaurants.ops.inventory.category.${c}`, c)}</option>)}
          </select>
        </div>
      </div>
      <div className="fd-settings-field-grid">
        <div className="fd-field">
          <label htmlFor="inv-unit">{t('restaurants.ops.inventory.unitLabel', 'Unit')}</label>
          <input id="inv-unit" value={form.unit} onChange={set('unit')} placeholder="ea" />
        </div>
        <div className="fd-field">
          <label htmlFor="inv-qty">{t('restaurants.ops.inventory.quantityLabel', 'On hand')}</label>
          <input id="inv-qty" type="number" step="any" value={form.quantity} onChange={set('quantity')} />
        </div>
        <div className="fd-field">
          <label htmlFor="inv-low">{t('restaurants.ops.inventory.thresholdLabel', 'Low-stock at')}</label>
          <input id="inv-low" type="number" step="any" value={form.lowStockThreshold} onChange={set('lowStockThreshold')} />
        </div>
      </div>
      <div className="fd-settings-actions">
        <button type="submit" className="fd-btn fd-btn-sm" disabled={saving || !form.name.trim()} data-track="ui.52793f2559.24">{t('food.common.save', 'Save')}</button>
        <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={onCancel} data-track="ui.52793f2559.25">{t('food.common.back', 'Back')}</button>
      </div>
    </form>
  );
}

function AdjustModal({ t, item, onClose, onApply }) {
  const dialogRef = useOperationsDialog('#adj-val');
  const [type, setType] = useState('receive');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const payload = { type, note };
    if (type === 'count') payload.quantity = Number(value) || 0;
    else payload.delta = Number(value) || 0;
    await onApply(item.id, payload);
    setBusy(false);
  };

  return (
    <div
      ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true"
      aria-label={t('restaurants.ops.inventory.adjustTitle', 'Adjust stock')}
      className="fd-ops-modal-overlay merchant-tool-modal"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => trapOperationsDialog(e, onClose)}
    >
      <form onSubmit={submit} className="fd-ops-modal fd-ops-modal--narrow" data-track="ui.52793f2559.26">
        <h3 className="fd-ops-form-title">{t('restaurants.ops.inventory.adjustTitle', 'Adjust stock')}: {item.name}</h3>
        <p className="fd-card-meta">{t('restaurants.ops.inventory.onHand', 'On hand')}: {fmtQty(item.quantity)} {item.unit}</p>
        <div className="fd-field">
          <label htmlFor="adj-type">{t('restaurants.ops.inventory.adjustType', 'Type')}</label>
          <select id="adj-type" value={type} onChange={(e) => setType(e.target.value)}>
            {['receive', 'waste', 'usage', 'count', 'correction'].map((ty) => (
              <option key={ty} value={ty}>{t(`restaurants.ops.inventory.adjType.${ty}`, ty)}</option>
            ))}
          </select>
        </div>
        <div className="fd-field">
          <label htmlFor="adj-val">{type === 'count' ? t('restaurants.ops.inventory.countedLabel', 'Counted quantity') : t('restaurants.ops.inventory.amountLabel', 'Amount')}</label>
          <input id="adj-val" type="number" step="any" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <div className="fd-field">
          <label htmlFor="adj-note">{t('restaurants.ops.inventory.noteLabel', 'Note (optional)')}</label>
          <input id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="fd-ops-modal-actions">
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={onClose} data-track="ui.52793f2559.27">{t('food.common.back', 'Cancel')}</button>
          <button type="submit" className="fd-btn fd-btn-sm" disabled={busy} data-track="ui.52793f2559.28">{t('restaurants.ops.inventory.apply', 'Apply')}</button>
        </div>
      </form>
    </div>
  );
}

// ── Temperature logs (Phase 7, gap 11) ─────────────────────────────────────
// Daily fridge/freezer readings checked against the storage area's
// configured range. A breach flags the row and notifies managers
// server-side; a manager links the breach to a corrective action from
// the existing audits flow (the action stays the workflow, the log is
// the evidence trail).
const CLOSED_ACTION_STATUSES = new Set(['done', 'completed', 'cancelled', 'closed']);

export function TemperatureLogsPanel(props) {
  return <OpsScopedStore key={scopeKey(props.restaurant,props.staffMode)} Component={TemperatureWorkspace} {...props}/>;
}
function TemperatureWorkspace({ t, restaurant, bare, onStats, staffMode = false,selection,onScopeBusy }) {
  const {current,seq,lock}=useOpsScope();
  const restaurantId = restaurant.id;
  const [areas, setAreas] = useState([]);
  const [logs, setLogs] = useState([]);
  const [summary, setSummary] = useState(null);
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [breachOnly, setBreachOnly] = useState(false);
  const [form, setForm] = useState({ areaId: '', stationLabel: '', readingCelsius: '', note: '' });
  const [linkFor, setLinkFor] = useState(null);
  const [linkActionId, setLinkActionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionsError, setActionsError] = useState(false);

  const [loadedFilter,setLoadedFilter]=useState(null);
  const load=useCallback(()=>{
    if(!current())return;
    const token=++seq.current;
    setLoading(true);setLoadedFilter(null);setLoadError(false);setActionsError(false);setLinkFor(null);setLinkActionId('');
    Promise.allSettled([
      listStorageAreas(restaurantId),
      listTemperatureLogs(restaurantId,{date:localDate(selection.store?.timezone || restaurant.timezone || 'UTC'),from:localDate(selection.store?.timezone || restaurant.timezone || 'UTC'),to:localDate(selection.store?.timezone || restaurant.timezone || 'UTC'),locationId:selection.locationId,breachOnly:breachOnly||undefined}),
      staffMode?Promise.resolve([]):listCorrectiveActions(restaurantId),
    ]).then(([ar,lg,ac])=>{
      if(!current()||token!==seq.current)return;
      if(ar.status!=='fulfilled'||!Array.isArray(ar.value)||lg.status!=='fulfilled'||!Array.isArray(lg.value?.logs)){
        setLoadError(true);setAreas([]);setLogs([]);setSummary(null);onStats?.({temperatureLogs:null});
      }else {
        setAreas(ar.value);setLogs(lg.value.logs);setSummary(lg.value.summary||null);setLoadedFilter(breachOnly);
        setForm(f=>ar.value.some(a=>String(a.id)===f.areaId)?f:{...f,areaId:''});
        onStats?.({temperatureLogs:lg.value.logs.length});
      }
      if(ac.status==='fulfilled'&&Array.isArray(ac.value))setActions(ac.value.filter(a=>!CLOSED_ACTION_STATUSES.has(String(a.status||'').toLowerCase())));
      else{setActions([]);setActionsError(true);}
      setLoading(false);
    });
  },[restaurantId,t,onStats,selection.locationId,breachOnly,staffMode]);
  useEffect(()=>{load();return()=>{seq.current++;};},[load]);

  const submit = async (e) => {
    e.preventDefault();
    const reading = Number(form.readingCelsius);
    if(!current()||lock.current||loading||loadError||loadedFilter!==breachOnly)return;
    if (!areas.some(area=>String(area.id)===form.areaId) || form.readingCelsius.trim()==='' || !Number.isFinite(reading) || reading < -60 || reading > 200) {
      toast.error(t('restaurants.ops.temperature.invalid', 'Choose an area and enter a reading.'));
      return;
    }
    lock.current=true;setBusy(true);onScopeBusy(true);
    try {
      const res = await recordTemperatureLog(restaurantId, {
        areaId: Number(form.areaId),
        stationLabel: form.stationLabel.trim() || undefined,
        readingCelsius: reading,
        businessDate:localDate(selection.store?.timezone || restaurant.timezone || 'UTC'),
        note: form.note.trim() || undefined,
        locationId: selection.locationId || undefined,
      });
      if(!current())return;
      if (res?.breach) toast.error(t('restaurants.ops.temperature.breachRecorded', 'Breach recorded. Managers have been notified.'));
      else toast.success(t('restaurants.ops.temperature.recorded', 'Reading recorded.'));
      setForm({ areaId: form.areaId, stationLabel: '', readingCelsius: '', note: '' });
      load();
    } catch (err) {
      toast.error(apiErr(err, t('restaurants.ops.temperature.recordError', 'Could not record the reading.')));
    } finally {
      lock.current=false;if(current()){setBusy(false);onScopeBusy(false);}
    }
  };

  const link = async (logId) => {
    if (!current()||lock.current||loading||loadError||actionsError||staffMode||loadedFilter!==breachOnly||!logs.some(log=>log.id===logId)||!actions.some(a=>String(a.id)===linkActionId)) return;
    lock.current=true;setBusy(true);onScopeBusy(true);
    try {
      await linkTemperatureCorrectiveAction(restaurantId, logId, { correctiveActionId: Number(linkActionId) });
      if(!current())return;
      toast.success(t('restaurants.ops.temperature.actionLinked', 'Corrective action linked.'));
      setLinkFor(null);
      setLinkActionId('');
      load();
    } catch (err) {
      toast.error(apiErr(err, t('restaurants.ops.temperature.linkError', 'Could not link the action.')));
    } finally {
      lock.current=false;if(current()){setBusy(false);onScopeBusy(false);}
    }
  };

  const areaRange = (area) => {
    if (area == null) return '';
    if (area.temperature_min_c != null && area.temperature_max_c != null) {
      return `${Number(area.temperature_min_c)}–${Number(area.temperature_max_c)}°C`;
    }
    return area.temperature_range || '';
  };

  if (loading || (loadedFilter!==breachOnly && !loadError)) return <div className="fd-empty" role="status">{t('food.common.loading', 'Loading…')}</div>;
  if (loadError) return <div className="fd-empty"><SectionLoadError onRetry={load} /></div>;

  return (
    <div className="fd-ops-panel merchant-tool merchant-tool--temperature">
      {!bare && <h3 className="fd-ops-panel-title">{t('restaurants.ops.temperature.title', 'Temperature logs')}</h3>}
      {actionsError && <SectionLoadError compact onRetry={load} />}
      {summary && (
        <p className="fd-card-meta">
          {t('restaurants.ops.temperature.summary', {
            readings: summary.readings ?? '—',
            breaches: summary.breaches ?? '—',
            areas: summary.areas_logged ?? '—',
          })}
        </p>
      )}
      <form onSubmit={submit} className="fd-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }} data-track="ui.52793f2559.32">
        <div className="fd-field">
          <label htmlFor="tl-area">{t('restaurants.ops.temperature.areaLabel', 'Storage area')}</label>
          <select id="tl-area" value={form.areaId} onChange={(e) => setForm((f) => ({ ...f, areaId: e.target.value }))}>
            <option value="">{t('restaurants.ops.temperature.areaPlaceholder', 'Choose an area')}</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>{a.name}{areaRange(a) ? ` (${areaRange(a)})` : ''}</option>
            ))}
          </select>
        </div>
        <div className="fd-field">
          <label htmlFor="tl-station">{t('restaurants.ops.temperature.stationLabel', 'Station (optional)')}</label>
          <input id="tl-station" value={form.stationLabel} onChange={(e) => setForm((f) => ({ ...f, stationLabel: e.target.value }))} />
        </div>
        <div className="fd-field">
          <label htmlFor="tl-reading">{t('restaurants.ops.temperature.readingLabel', 'Reading (°C)')}</label>
          <input id="tl-reading" type="number" min="-60" max="200" step="0.1" inputMode="decimal" value={form.readingCelsius} onChange={(e) => setForm((f) => ({ ...f, readingCelsius: e.target.value }))} required />
        </div>
        <div className="fd-field">
          <label htmlFor="tl-note">{t('restaurants.ops.temperature.noteLabel', 'Note (optional)')}</label>
          <input id="tl-note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </div>
        <button type="submit" className="fd-btn fd-btn-sm" disabled={busy || !form.areaId || form.readingCelsius.trim()===''} data-track="restaurant_temperature_log_record">
          {t('restaurants.ops.temperature.record', 'Record reading')}
        </button>
      </form>
      {areas.length === 0 && (
        <p className="fd-card-meta">{t('restaurants.ops.temperature.noAreas', 'No storage areas yet. Add one in Inventory first so readings can be checked against a range.')}</p>
      )}
      <div className="fd-row" style={{ gap: 8, marginTop: 8 }}>
        <label className="fd-field fd-field-inline">
          <input type="checkbox" disabled={busy} checked={breachOnly} onChange={(e) => setBreachOnly(e.target.checked)} data-track="ui.52793f2559.33" />
          <span>{t('restaurants.ops.temperature.breachesOnly', 'Breaches only')}</span>
        </label>
        <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={load} data-track="restaurant_temperature_log_refresh">
          {t('food.common.refresh', 'Refresh')}
        </button>
      </div>
      {logs.length === 0 ? (
        <p className="fd-card-meta">{t('restaurants.ops.temperature.noLogs', 'No readings logged today yet.')}</p>
      ) : (
        <ul className="fd-list">
          {logs.map((log) => (
            <li key={log.id}>
              <bdi dir="ltr">{log.recorded_at ? new Date(log.recorded_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</bdi>
              {' · '}{log.area_name || log.area_id}
              {log.station_label ? ` · ${log.station_label}` : ''}
              {' · '}<bdi dir="ltr">{Number(log.reading_celsius)}°C</bdi>
              {log.threshold_min_c != null && log.threshold_max_c != null
                ? ` (${t('restaurants.ops.temperature.range', { min: Number(log.threshold_min_c), max: Number(log.threshold_max_c) })})`
                : ` (${t('restaurants.ops.temperature.noRange', 'no range set')})`}
              {log.breach && (
                <span> · <strong>{t('restaurants.ops.temperature.breach', 'Breach')}</strong></span>
              )}
              {log.note ? ` · ${log.note}` : ''}
              {log.corrective_action_id ? (
                <span> · {t('restaurants.ops.temperature.actionLinkedShort', { id: log.corrective_action_id })}</span>
              ) : log.breach && !staffMode && (
                <span>
                  {' · '}
                  {linkFor === log.id ? (
                    <>
                      <select value={linkActionId} onChange={(e) => setLinkActionId(e.target.value)} aria-label={t('restaurants.ops.temperature.chooseAction', 'Choose corrective action')}>
                        <option value="">{t('restaurants.ops.temperature.chooseAction', 'Choose corrective action')}</option>
                        {actions.map((a) => (
                          <option key={a.id} value={a.id}>{a.title || a.description || `#${a.id}`}</option>
                        ))}
                      </select>
                      {' '}
                      <button type="button" className="fd-btn fd-btn-sm" disabled={busy || !linkActionId || actionsError} onClick={() => link(log.id)} data-track="restaurant_temperature_log_link_action">
                        {t('restaurants.ops.temperature.linkAction', 'Link action')}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={() => { setLinkFor(log.id); setLinkActionId(''); }} data-track="restaurant_temperature_log_link_start">
                      {t('restaurants.ops.temperature.linkAction', 'Link action')}
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

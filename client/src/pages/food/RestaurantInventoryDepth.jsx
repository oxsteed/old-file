// Inventory depth panel: count program, expiry safety / recall, and
// replenishment intelligence. Every action lands on the one lot ledger;
// drafts and holds never order, approve, or write stock off by themselves.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  approveInventoryCountSession,
  cancelInventoryCountSession,
  closeInventoryRecall,
  countInventoryLine,
  createInventoryCountSession,
  createInventoryRecall,
  createInventoryTransfer,
  dispositionInventoryRecallLot,
  draftInventoryReplenishment,
  getInventoryCountSession,
  getInventoryExpiryWatchlist,
  getInventoryFoodCost,
  getInventoryRecall,
  getInventoryReplenishment,
  getInventoryStoreRollup,
  listInventoryCountDue,
  listInventoryCountSessions,
  listInventoryItems,
  listInventoryRecalls,
  listInventoryTransfers,
  receiveInventoryTransfer,
  recountInventoryLine,
  submitInventoryCountSession,
  writeOffExpiredInventory,
} from '../../api/restaurants';
import { apiErrorMessage } from './foodShared';

function operationId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export default function RestaurantInventoryDepth({ restaurantId, canUpdate, canManage, onChanged }) {
  const { t } = useTranslation();
  const [section, setSection] = useState('counts');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [due, setDue] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [openSession, setOpenSession] = useState(null);
  const [countInputs, setCountInputs] = useState({});
  const [sessionName, setSessionName] = useState('');
  const [watchlist, setWatchlist] = useState(null);
  const [recalls, setRecalls] = useState([]);
  const [openRecall, setOpenRecall] = useState(null);
  const [recallForm, setRecallForm] = useState({ title: '', lotNumber: '' });
  const [suggestions, setSuggestions] = useState([]);
  const [truncated, setTruncated] = useState({});
  const [transfers, setTransfers] = useState([]);
  const [rollup, setRollup] = useState([]);
  const [items, setItems] = useState([]);
  const [transferForm, setTransferForm] = useState({ itemId: '', destinationItemId: '', quantity: '', mode: 'completed' });
  const [receiveForms, setReceiveForms] = useState({});
  const [foodCost, setFoodCost] = useState(null);
  const [loading,setLoading]=useState(true);const loadSeq=useRef(0),actionLock=useRef(false);

  const load = useCallback(async () => {
    const seq=++loadSeq.current;setLoading(true);setError(false);
    try {
      const [dueResult, sessionRows, watch, recallRows, replenishment, transferRows, rollupResult, itemRows, foodCostResult] = await Promise.all([
        listInventoryCountDue(restaurantId),
        listInventoryCountSessions(restaurantId),
        getInventoryExpiryWatchlist(restaurantId, { horizonDays: 14 }),
        listInventoryRecalls(restaurantId),
        getInventoryReplenishment(restaurantId),
        listInventoryTransfers(restaurantId),
        getInventoryStoreRollup(restaurantId),
        listInventoryItems(restaurantId),
        getInventoryFoodCost(restaurantId),
      ]);
      if(seq!==loadSeq.current)return;
      setDue(dueResult?.due || []);
      setSessions(sessionRows);
      setWatchlist(watch);
      setRecalls(recallRows);
      setSuggestions(replenishment?.suggestions || []);
      setTransfers(transferRows?.transfers || []);
      setRollup(rollupResult?.stores || []);
      setItems(itemRows || []);
      setFoodCost(foodCostResult || null);
      setTruncated({
        counts: dueResult?.truncated === true,
        expiry: watch?.truncated === true,
        replenish: replenishment?.truncated === true,
        transfers: transferRows?.truncated === true,
        rollup: rollupResult?.truncated === true,
        recipe: foodCostResult?.truncated === true,
      });
      setError(false);
    } catch {
      if(seq===loadSeq.current)setError(true);
    }finally{if(seq===loadSeq.current)setLoading(false);}
  }, [restaurantId]);

  useEffect(()=>{load();return()=>{loadSeq.current++;};},[load]);

  const act = async (fn, successKey) => {
    if(actionLock.current||loading||error)return null;actionLock.current=true;
    setBusy(true);
    try {
      const result = await fn();
      if (successKey) toast.success(t(successKey));
      await load();
      if (onChanged) onChanged();
      return result;
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
      return null;
    } finally {
      actionLock.current=false;setBusy(false);
    }
  };

  const openSessionDetail = async (sessionId) => {
    const detail = await act(() => getInventoryCountSession(restaurantId, sessionId));
    if (detail) {
      setOpenSession(detail);
      setCountInputs(Object.fromEntries(
        (detail.lines || []).map((l) => [l.id, l.counted_quantity ?? ''])
      ));
    }
  };
  const refreshSession = async () => {
    if (openSession?.session?.id) await openSessionDetail(openSession.session.id);
  };
  const openRecallDetail = async (recallId) => {
    const detail = await act(() => getInventoryRecall(restaurantId, recallId));
    if (detail) setOpenRecall(detail);
  };

  if(loading)return <div className="fd-empty" role="status">{t("food.common.loading")}</div>;
  if (error) {
    return (
      <div className="fd-inv-alert" role="alert">
        {t('food.common.loadError')}{' '}
        <button type="button" className="fd-btn fd-btn-sm" onClick={load} data-track="ui.d04d2fe855.1">{t('food.common.retry')}</button>
      </div>
    );
  }

  return (
    <div className="fd-inventory-depth">
      <div className="fd-inv-tabs" role="tablist" aria-label={t('food.inv.tab_depth')}>
        {['counts', 'expiry', 'replenish', 'transfers', 'recipe'].map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            className={`fd-inv-tab${section === key ? ' fd-active' : ''}`}
            onClick={() => setSection(key)} data-track="ui.d04d2fe855.2"
          >
            {t(`food.inv.depth_${key}`)}
          </button>
        ))}
      </div>

      {section === 'counts' && (
        <div>
          <p className="fd-card-meta">{t('food.inv.depth_countsHint')}</p>
          {truncated.counts && <div className="fd-inv-alert" role="note">{t('food.inv.depth_truncated', { n: due.length })}</div>}
          <div className="fd-inv-alert" role="note">
            {t('food.inv.depth_dueCount', { n: due.length })}
            {due.slice(0, 5).map((item) => (
              <span key={item.id} className="fd-tag">
                {item.name}
                {item.days_since_count == null
                  ? ` · ${t('food.inv.depth_neverCounted')}`
                  : ` · ${t('food.inv.depth_daysSince', { n: item.days_since_count })}`}
              </span>
            ))}
          </div>
          {canUpdate && (
            <div className="fd-inv-bar">
              <input
                aria-label={t('food.inv.depth_sessionName')}
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder={t('food.inv.depth_sessionName')}
              />
              <button
                type="button"
                className="fd-btn fd-btn-sm"
                disabled={busy || !sessionName.trim()}
                onClick={async () => {
                  const created = await act(
                    () => createInventoryCountSession(restaurantId, {
                      name: sessionName.trim(), clientOperationId: operationId(),
                    }),
                    'food.inv.depth_sessionCreated'
                  );
                  if (created?.session?.id) { setSessionName(''); openSessionDetail(created.session.id); }
                }} data-track="ui.d04d2fe855.3"
              >
                {t('food.inv.depth_startCount')}
              </button>
            </div>
          )}
          <div className="fd-inv-list">
            {sessions.length === 0 && <span className="fd-card-meta">{t('food.inv.depth_noSessions')}</span>}
            {sessions.map((session) => (
              <div key={session.id} className="fd-inv-item">
                <div className="fd-inv-item-main">
                  <strong>{session.name}</strong>
                  <span className="fd-tag">{t(`food.inv.depth_sessionStatus_${session.status}`)}</span>
                  <span className="fd-card-meta">
                    {t('food.inv.depth_countedOf', { n: session.counted_count, total: session.line_count })}
                    {session.blind ? ` · ${t('food.inv.depth_blind')}` : ''}
                    {session.requires_approval ? ` · ${t('food.inv.depth_needsApproval')}` : ''}
                  </span>
                </div>
                <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={busy} onClick={() => openSessionDetail(session.id)} data-track="ui.d04d2fe855.4">
                  {t('food.inv.depth_open')}
                </button>
              </div>
            ))}
          </div>
          {openSession && (
            <div className="fd-inv-lots">
              <strong>{openSession.session.name}</strong>
              <span className="fd-tag">{t(`food.inv.depth_sessionStatus_${openSession.session.status}`)}</span>
              {openSession.lines.map((line) => (
                <div key={line.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{line.item_name}</strong>
                    <span className="fd-card-meta">
                      {line.expected_quantity == null
                        ? t('food.inv.depth_blind')
                        : `${t('food.inv.depth_expected')}: ${num(line.expected_quantity)} ${line.unit}`}
                      {line.variance_quantity != null && line.counted_quantity != null
                        ? ` · ${t('food.inv.depth_variance')}: ${num(line.variance_quantity)} (${num(line.variance_pct)}%)`
                        : ''}
                      {line.beyond_tolerance ? ` · ${t('food.inv.depth_beyondTolerance')}` : ''}
                    </span>
                  </div>
                  {openSession.session.status === 'in_progress' && canUpdate && (
                    <>
                      <input
                        aria-label={`${t('food.inv.depth_counted')} ${line.item_name}`}
                        type="number"
                        step="0.001"
                        min="0"
                        value={countInputs[line.id] ?? ''}
                        onChange={(e) => setCountInputs((prev) => ({ ...prev, [line.id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="fd-btn-sm fd-btn-secondary"
                        disabled={busy || countInputs[line.id] === '' || countInputs[line.id] == null}
                        onClick={async () => {
                          await act(() => countInventoryLine(restaurantId, openSession.session.id, line.id, {
                            countedQuantity: Number(countInputs[line.id]),
                            clientOperationId: operationId(),
                          }));
                          refreshSession();
                        }} data-track="ui.d04d2fe855.5"
                      >
                        {t('food.inv.depth_saveCount')}
                      </button>
                    </>
                  )}
                  {canManage && ['in_progress', 'submitted'].includes(openSession.session.status) && line.status === 'counted' && (
                    <button
                      type="button"
                      className="fd-btn-sm fd-btn-secondary"
                      disabled={busy}
                      onClick={async () => {
                        await act(() => recountInventoryLine(restaurantId, openSession.session.id, line.id));
                        refreshSession();
                      }} data-track="ui.d04d2fe855.6"
                    >
                      {t('food.inv.depth_recount')}
                    </button>
                  )}
                </div>
              ))}
              <div className="fd-inv-bar">
                {openSession.session.status === 'in_progress' && canUpdate && (
                  <button
                    type="button"
                    className="fd-btn fd-btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      const result = await act(
                        () => submitInventoryCountSession(restaurantId, openSession.session.id),
                        'food.inv.depth_submitted'
                      );
                      if (result?.requiresApproval) toast(t('food.inv.depth_needsApproval'));
                      refreshSession();
                    }} data-track="ui.d04d2fe855.7"
                  >
                    {t('food.inv.depth_submit')}
                  </button>
                )}
                {openSession.session.status === 'submitted' && canManage && (
                  <button
                    type="button"
                    className="fd-btn fd-btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      await act(
                        () => approveInventoryCountSession(restaurantId, openSession.session.id),
                        'food.inv.depth_posted'
                      );
                      refreshSession();
                    }} data-track="ui.d04d2fe855.8"
                  >
                    {t('food.inv.depth_approvePost')}
                  </button>
                )}
                {['in_progress', 'submitted'].includes(openSession.session.status) && canManage && (
                  <button
                    type="button"
                    className="fd-btn-sm fd-btn-danger"
                    disabled={busy}
                    onClick={async () => {
                      await act(() => cancelInventoryCountSession(restaurantId, openSession.session.id));
                      setOpenSession(null);
                    }} data-track="ui.d04d2fe855.9"
                  >
                    {t('food.common.cancel')}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {section === 'expiry' && (
        <div>
          <p className="fd-card-meta">{t('food.inv.depth_expiryHint')}</p>
          {truncated.expiry && <div className="fd-inv-alert" role="note">{t('food.inv.depth_truncated', { n: (watchlist?.lots || []).length })}</div>}
          <div className="fd-inv-bar">
            <span className="fd-card-meta">
              {t('food.inv.depth_expiredSummary', {
                n: watchlist?.summary?.expiredLots || 0,
                qty: watchlist?.summary?.expiredQuantity || 0,
              })}
            </span>
            {canManage && (watchlist?.summary?.expiredLots || 0) > 0 && (
              <button
                type="button"
                className="fd-btn-sm fd-btn-danger"
                disabled={busy}
                onClick={() => act(
                  () => writeOffExpiredInventory(restaurantId, { reason: 'expired' }),
                  'food.inv.depth_expiredWrittenOff'
                )} data-track="ui.d04d2fe855.10"
              >
                {t('food.inv.depth_writeOffExpired')}
              </button>
            )}
          </div>
          <div className="fd-inv-list">
            {(watchlist?.lots || []).length === 0 && (
              <span className="fd-card-meta">{t('food.inv.depth_noExpiring')}</span>
            )}
            {(watchlist?.lots || []).map((lot) => (
              <div key={lot.lot_id} className="fd-inv-item">
                <div className="fd-inv-item-main">
                  <strong>{lot.item_name}</strong>
                  <span className="fd-tag">{lot.lot_number || t('food.inv.noLotNumber')}</span>
                  <span className="fd-card-meta">
                    {lot.is_expired
                      ? t('food.inv.expired')
                      : t('food.inv.depth_daysLeft', { n: lot.days_until_expiry })}
                    {lot.status === 'quarantined' ? ` · ${t('food.inv.quarantined')}` : ''}
                  </span>
                </div>
                <div className="fd-inv-item-stock">{num(lot.quantity)} {lot.unit}</div>
              </div>
            ))}
          </div>

          <h4>{t('food.inv.depth_recalls')}</h4>
          <p className="fd-card-meta">{t('food.inv.depth_recallHint')}</p>
          {canUpdate && (
            <div className="fd-inv-bar">
              <input
                aria-label={t('food.inv.depth_recallTitle')}
                value={recallForm.title}
                onChange={(e) => setRecallForm((f) => ({ ...f, title: e.target.value }))}
                placeholder={t('food.inv.depth_recallTitle')}
              />
              <input
                aria-label={t('food.inv.lotNumber')}
                value={recallForm.lotNumber}
                onChange={(e) => setRecallForm((f) => ({ ...f, lotNumber: e.target.value }))}
                placeholder={t('food.inv.lotNumber')}
              />
              <button
                type="button"
                className="fd-btn fd-btn-sm"
                disabled={busy || !recallForm.title.trim() || !recallForm.lotNumber.trim()}
                onClick={async () => {
                  const created = await act(
                    () => createInventoryRecall(restaurantId, {
                      title: recallForm.title.trim(),
                      lotNumber: recallForm.lotNumber.trim(),
                      clientOperationId: operationId(),
                    }),
                    'food.inv.depth_recallCreated'
                  );
                  if (created?.recall?.id) {
                    setRecallForm({ title: '', lotNumber: '' });
                    openRecallDetail(created.recall.id);
                  }
                }} data-track="ui.d04d2fe855.11"
              >
                {t('food.inv.depth_startRecall')}
              </button>
            </div>
          )}
          <div className="fd-inv-list">
            {recalls.length === 0 && <span className="fd-card-meta">{t('food.inv.depth_noRecalls')}</span>}
            {recalls.map((recall) => (
              <div key={recall.id} className="fd-inv-item">
                <div className="fd-inv-item-main">
                  <strong>{recall.title}</strong>
                  <span className="fd-tag">{t(`food.inv.depth_recallStatus_${recall.status}`)}</span>
                  <span className="fd-card-meta">
                    {t('food.inv.depth_heldLots', { n: recall.held_count, qty: num(recall.held_quantity) })}
                  </span>
                </div>
                <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={busy} onClick={() => openRecallDetail(recall.id)} data-track="ui.d04d2fe855.12">
                  {t('food.inv.depth_open')}
                </button>
              </div>
            ))}
          </div>
          {openRecall && (
            <div className="fd-inv-lots">
              <strong>{openRecall.recall.title}</strong>
              <span className="fd-tag">{t(`food.inv.depth_recallStatus_${openRecall.recall.status}`)}</span>
              {openRecall.lots.map((lot) => (
                <div key={lot.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{lot.item_name}</strong>
                    <span className="fd-tag">{lot.lot_number || t('food.inv.noLotNumber')}</span>
                    <span className="fd-card-meta">
                      {t(`food.inv.depth_disposition_${lot.disposition}`)} · {num(lot.quantity_at_hold)} {lot.unit}
                    </span>
                  </div>
                  {canManage && lot.disposition === 'held' && openRecall.recall.status !== 'closed' && (
                    <>
                      <button
                        type="button"
                        className="fd-btn-sm fd-btn-secondary"
                        disabled={busy}
                        onClick={async () => {
                          await act(() => dispositionInventoryRecallLot(
                            restaurantId, openRecall.recall.id, lot.lot_id, { action: 'release' }
                          ));
                          openRecallDetail(openRecall.recall.id);
                        }} data-track="ui.d04d2fe855.13"
                      >
                        {t('food.inv.releaseQuarantine')}
                      </button>
                      <button
                        type="button"
                        className="fd-btn-sm fd-btn-danger"
                        disabled={busy}
                        onClick={async () => {
                          await act(() => dispositionInventoryRecallLot(
                            restaurantId, openRecall.recall.id, lot.lot_id, { action: 'write_off' }
                          ));
                          openRecallDetail(openRecall.recall.id);
                        }} data-track="ui.d04d2fe855.14"
                      >
                        {t('food.inv.writeOff')}
                      </button>
                    </>
                  )}
                </div>
              ))}
              <div className="fd-card-meta">
                {t('food.inv.depth_traceOrders', { n: openRecall.trace.length })}
                {openRecall.trace.slice(0, 10).map((row) => (
                  <span key={`${row.lot_id}-${row.food_order_id}-${row.created_at}`} className="fd-tag">
                    #{row.food_order_id} · {num(row.quantity)} · {row.order_status || ''}
                  </span>
                ))}
              </div>
              {canManage && openRecall.recall.status !== 'closed' && (
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busy}
                  onClick={async () => {
                    await act(
                      () => closeInventoryRecall(restaurantId, openRecall.recall.id),
                      'food.inv.depth_recallClosed'
                    );
                    openRecallDetail(openRecall.recall.id);
                  }} data-track="ui.d04d2fe855.15"
                >
                  {t('food.inv.depth_closeRecall')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {section === 'replenish' && (
        <div>
          <p className="fd-card-meta">{t('food.inv.depth_replenishHint')}</p>
          {truncated.replenish && <div className="fd-inv-alert" role="note">{t('food.inv.depth_truncated', { n: suggestions.length })}</div>}
          <div className="fd-inv-bar">
            {canUpdate && suggestions.some((s) => s.basis.needsOrder && s.openRequestCount === 0) && (
              <button
                type="button"
                className="fd-btn fd-btn-sm"
                disabled={busy}
                onClick={() => act(
                  () => draftInventoryReplenishment(restaurantId, {}),
                  'food.inv.depth_drafted'
                )} data-track="ui.d04d2fe855.16"
              >
                {t('food.inv.depth_draftAll')}
              </button>
            )}
          </div>
          <div className="fd-inv-list">
            {suggestions.length === 0 && (
              <span className="fd-card-meta">{t('food.inv.depth_noSuggestions')}</span>
            )}
            {suggestions.map((s) => (
              <div key={s.inventoryItemId} className={`fd-inv-item${s.basis.needsOrder ? ' fd-inv-item--low' : ''}`}>
                <div className="fd-inv-item-main">
                  <strong>{s.name}</strong>
                  <span className="fd-tag">{t(`food.inv.depth_confidence_${s.basis.confidence}`)}</span>
                  <div className="fd-inv-item-stock">
                    {t('food.inv.depth_basis', {
                      daily: s.basis.dailyUsage,
                      unit: s.unit,
                      window: s.basis.windowDays,
                      lead: s.basis.leadTimeDays,
                      cover: s.basis.daysOfCover ?? '—',
                      available: s.basis.availableQuantity,
                      onOrder: s.basis.onOrderQuantity,
                    })}
                  </div>
                  {s.basis.needsOrder && (
                    <div className="fd-card-meta">
                      {t('food.inv.depth_suggested', { qty: s.basis.suggestedQuantity, unit: s.unit })}
                      {s.openRequestCount > 0 ? ` · ${t('food.inv.depth_openRequest')}` : ''}
                    </div>
                  )}
                </div>
                {canUpdate && s.basis.needsOrder && s.openRequestCount === 0 && (
                  <button
                    type="button"
                    className="fd-btn-sm fd-btn-secondary"
                    disabled={busy}
                    onClick={() => act(
                      () => draftInventoryReplenishment(restaurantId, { itemIds: [s.inventoryItemId] }),
                      'food.inv.depth_drafted'
                    )} data-track="ui.d04d2fe855.17"
                  >
                    {t('food.inv.depth_draft')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {section === 'transfers' && (
        <div>
          <p className="fd-card-meta">{t('food.inv.depth_transfersHint')}</p>
          {(truncated.transfers || truncated.rollup) && (
            <div className="fd-inv-alert" role="note">{t('food.inv.depth_truncated', { n: transfers.length })}</div>
          )}
          <div className="fd-inv-list">
            {rollup.length === 0 && (
              <span className="fd-card-meta">{t('food.inv.depth_noStores')}</span>
            )}
            {rollup.map((store) => (
              <div key={store.locationId ?? 'unassigned'} className="fd-inv-item">
                <div className="fd-inv-item-main">
                  <strong>{store.locationName || t('food.inv.depth_unassignedStore')}</strong>
                  <span className="fd-card-meta">
                    {t('food.inv.depth_rollupLine', {
                      items: store.itemCount,
                      usable: store.usableQuantity,
                      reserved: store.reservedQuantity,
                      expired: store.expiredQuantity,
                      quarantined: store.quarantinedQuantity,
                      low: store.lowCount,
                    })}
                    {' · '}
                    {store.inTransitCount > 0 && (
                      <>
                        {' · '}
                        {t('food.inv.depth_inTransitLine', {
                          count: store.inTransitCount,
                          quantity: store.inTransitQuantity,
                          overdue: store.inTransitOverdueCount,
                        })}
                      </>
                    )}
                    {' · '}
                    {store.stockValue == null
                      ? (store.costCurrencies.length > 1
                        ? t('food.inv.depth_mixedCurrency', { currencies: store.costCurrencies.join(', ') })
                        : t('food.inv.depth_noStockValue'))
                      : t('food.inv.depth_stockValue', { value: store.stockValue, currency: store.stockValueCurrency })}
                  </span>
                </div>
              </div>
            ))}
          </div>
          {canUpdate && (() => {
            const source = items.find((i) => String(i.id) === transferForm.itemId);
            const destinations = source
              ? items.filter((i) => i.location_id != null
                && Number(i.location_id) !== Number(source.location_id)
                && String(i.unit || '').toLowerCase() === String(source.unit || '').toLowerCase())
              : [];
            return (
              <div className="fd-inv-bar">
                <select
                  aria-label={t('food.inv.depth_transferSource')}
                  value={transferForm.itemId}
                  onChange={(e) => setTransferForm((f) => ({ ...f, itemId: e.target.value, destinationItemId: '', quantity: '' }))}
                >
                  <option value="">{t('food.inv.depth_transferSource')}</option>
                  {items.filter((i) => i.location_id != null && num(i.available_quantity) > 0).map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {num(i.available_quantity)} {i.unit}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('food.inv.depth_transferDestination')}
                  value={transferForm.destinationItemId}
                  disabled={!source}
                  onChange={(e) => setTransferForm((f) => ({ ...f, destinationItemId: e.target.value }))}
                >
                  <option value="">{t('food.inv.depth_transferDestination')}</option>
                  {destinations.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                      {rollup.find((store) => Number(store.locationId) === Number(i.location_id))?.locationName
                        ? ` · ${rollup.find((store) => Number(store.locationId) === Number(i.location_id)).locationName}`
                        : ''}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={t('food.inv.depth_transferQuantity')}
                  type="number"
                  step="0.001"
                  min="0"
                  value={transferForm.quantity}
                  onChange={(e) => setTransferForm((f) => ({ ...f, quantity: e.target.value }))}
                  placeholder={t('food.inv.depth_transferQuantity')}
                />
                <select
                  aria-label={t('food.inv.depth_transferMode')}
                  value={transferForm.mode}
                  onChange={(e) => setTransferForm((f) => ({ ...f, mode: e.target.value }))}
                >
                  <option value="completed">{t('food.inv.depth_transferModeImmediate')}</option>
                  <option value="in_transit">{t('food.inv.depth_transferModeInTransit')}</option>
                </select>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busy || !transferForm.itemId || !transferForm.destinationItemId
                    || !(Number(transferForm.quantity) > 0)}
                  onClick={async () => {
                    const done = await act(
                      () => createInventoryTransfer(restaurantId, {
                        itemId: Number(transferForm.itemId),
                        destinationItemId: Number(transferForm.destinationItemId),
                        quantity: Number(transferForm.quantity),
                        status: transferForm.mode,
                        clientOperationId: operationId(),
                      }),
                      transferForm.mode === 'in_transit'
                        ? 'food.inv.depth_transferDispatched'
                        : 'food.inv.depth_transferDone'
                    );
                    if (done) setTransferForm({ itemId: '', destinationItemId: '', quantity: '', mode: 'completed' });
                  }} data-track="ui.d04d2fe855.18"
                >
                  {t(transferForm.mode === 'in_transit'
                    ? 'food.inv.depth_transferDispatch'
                    : 'food.inv.depth_transferSubmit')}
                </button>
                {source && destinations.length === 0 && (
                  <span className="fd-card-meta">{t('food.inv.depth_noDestination')}</span>
                )}
              </div>
            );
          })()}
          <div className="fd-inv-list">
            {transfers.length === 0 && (
              <span className="fd-card-meta">{t('food.inv.depth_noTransfers')}</span>
            )}
            {transfers.map((transfer) => {
              const remaining = Math.max(0, num(transfer.quantity)
                - num(transfer.received_quantity) - num(transfer.discrepancy_quantity));
              const receiveForm = receiveForms[transfer.id] || { quantity: '', discrepancyQuantity: '', note: '' };
              const setReceiveForm = (patch) => setReceiveForms((forms) => ({
                ...forms, [transfer.id]: { ...receiveForm, ...patch },
              }));
              const canReceive = canUpdate && transfer.kind === 'store'
                && ['in_transit', 'partially_received'].includes(transfer.status);
              return (
              <div key={transfer.id} className="fd-inv-item">
                <div className="fd-inv-item-main">
                  <strong>{transfer.item_name}</strong>
                  <span className="fd-tag">
                    {t(transfer.kind === 'store' ? 'food.inv.depth_transferStore' : 'food.inv.depth_transferArea')}
                  </span>
                  <span className="fd-card-meta">
                    {transfer.from_area_name} → {transfer.to_area_name}
                    {' · '}{t(`food.inv.depth_transferStatus_${transfer.status}`)}
                    {transfer.kind === 'store' && (
                      <>
                        {' · '}{t('food.inv.depth_transferReceivedLine', {
                          received: num(transfer.received_quantity),
                          discrepancy: num(transfer.discrepancy_quantity),
                          remaining,
                          unit: transfer.unit,
                        })}
                      </>
                    )}
                  </span>
                  {canReceive && (
                    <span className="fd-inv-bar">
                      <input
                        aria-label={t('food.inv.depth_receiveQuantity')}
                        type="number"
                        step="0.001"
                        min="0"
                        max={remaining}
                        value={receiveForm.quantity}
                        onChange={(e) => setReceiveForm({ quantity: e.target.value })}
                        placeholder={t('food.inv.depth_receiveQuantity')}
                      />
                      {canManage && (
                        <>
                          <input
                            aria-label={t('food.inv.depth_discrepancyQuantity')}
                            type="number"
                            step="0.001"
                            min="0"
                            max={remaining}
                            value={receiveForm.discrepancyQuantity}
                            onChange={(e) => setReceiveForm({ discrepancyQuantity: e.target.value })}
                            placeholder={t('food.inv.depth_discrepancyQuantity')}
                          />
                          <input
                            aria-label={t('food.inv.depth_discrepancyNote')}
                            value={receiveForm.note}
                            onChange={(e) => setReceiveForm({ note: e.target.value })}
                            placeholder={t('food.inv.depth_discrepancyNote')}
                          />
                        </>
                      )}
                      <button
                        type="button"
                        className="fd-btn fd-btn-sm"
                        disabled={busy
                          || !(num(receiveForm.quantity) + num(receiveForm.discrepancyQuantity) > 0)
                          || num(receiveForm.quantity) + num(receiveForm.discrepancyQuantity) > remaining
                          || (num(receiveForm.discrepancyQuantity) > 0 && !receiveForm.note.trim())}
                        onClick={async () => {
                          const done = await act(
                            () => receiveInventoryTransfer(restaurantId, transfer.id, {
                              quantity: num(receiveForm.quantity),
                              discrepancyQuantity: num(receiveForm.discrepancyQuantity),
                              note: receiveForm.note.trim() || undefined,
                              clientOperationId: operationId(),
                            }),
                            'food.inv.depth_receiveDone'
                          );
                          if (done) {
                            setReceiveForms((forms) => ({ ...forms, [transfer.id]: undefined }));
                            if (num(done.expiredQuantity) > 0) {
                              toast.error(t('food.inv.depth_receiveExpired', {
                                quantity: num(done.expiredQuantity), unit: transfer.unit,
                              }));
                            }
                          }
                        }} data-track="ui.d04d2fe855.19"
                      >
                        {t('food.inv.depth_receiveSubmit')}
                      </button>
                    </span>
                  )}
                </div>
                <div className="fd-inv-item-stock">{num(transfer.quantity)} {transfer.unit}</div>
              </div>
              );
            })}
          </div>
        </div>
      )}
      {section === 'recipe' && (
        <div>
          <p className="fd-card-meta">{t('food.inv.depth_recipeHint')}</p>
          {truncated.recipe && (
            <div className="fd-inv-alert" role="note">
              {t('food.inv.depth_truncated', { n: (foodCost?.rows || []).length })}
            </div>
          )}
          {foodCost?.totals && (
            <div className="fd-inv-alert" role="note">
              {t('food.inv.depth_recipeTotals', {
                netSales: foodCost.totals.net_sales ?? '—',
                currency: foodCost.totals.currency_code || '',
                theoreticalPct: foodCost.totals.theoretical_cost_pct ?? '—',
                actualPct: foodCost.totals.actual_cost_pct ?? '—',
                flagged: foodCost.totals.flagged_items ?? 0,
              })}
            </div>
          )}
          <div className="fd-inv-list">
            {(foodCost?.rows || []).length === 0 && (
              <span className="fd-card-meta">{t('food.inv.depth_recipeEmpty')}</span>
            )}
            {(foodCost?.rows || []).map((row) => (
              <div key={row.inventory_item_id} className="fd-inv-item">
                <div className="fd-inv-item-main">
                  <strong>{row.name}</strong>
                  {row.location_name && <span className="fd-tag">{row.location_name}</span>}
                  {row.variance_flagged && (
                    <span className="fd-tag">{t('food.inv.depth_recipeFlagged')}</span>
                  )}
                  <span className="fd-card-meta">
                    {t('food.inv.depth_recipeLine', {
                      theoretical: num(row.theoretical_quantity),
                      actual: num(row.actual_quantity),
                      variance: num(row.variance_quantity),
                      variancePct: row.variance_pct ?? '—',
                      unit: row.unit,
                      usage: num(row.usage_quantity),
                      restored: num(row.restored_quantity),
                      waste: num(row.waste_quantity),
                      writeOff: num(row.write_off_quantity),
                      shrinkage: num(row.count_shrinkage_quantity),
                    })}
                    {' · '}
                    {row.unit_cost == null
                      ? t('food.inv.depth_recipeNoCost')
                      : row.cost_currency_mismatch
                        ? t('food.inv.depth_mixedCurrency', { currencies: row.unit_cost_currency_code || '' })
                        : t('food.inv.depth_recipeCostLine', {
                          theoreticalCost: num(row.theoretical_cost),
                          actualCost: num(row.actual_cost),
                          currency: foodCost?.totals?.currency_code || '',
                        })}
                  </span>
                </div>
                <div className="fd-inv-item-stock">
                  {num(row.variance_quantity)} {row.unit}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

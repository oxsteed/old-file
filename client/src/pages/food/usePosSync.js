// usePosSync — wires the web POS to the offline-sync pipeline that was
// previously server-only. The server exposes:
//   GET  /restaurants/:id/pos/sync/status        (degraded/error overview)
//   POST /restaurants/:id/pos/sync/ack           (report operation states)
// Generic failed mutations are never auto-retried (money fails closed). Cash
// checkout is the deliberate exception: its order and payment requests carry
// stable idempotency keys, so a cash-only network failure can be replayed
// safely after reconnecting. Card, mobile and credit operations are never
// replayed by this browser queue.
import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api/axios';
import { durableQueue, withQueueReplayLock } from '../../api/durableLocalQueue';
import { isNetworkFailure, flushDurableCashQueue } from './offlineCashReplay';
import { cashCorrectionIdentity, matchesCashCorrection } from './lateCashCorrection';

export { isNetworkFailure, replayCashOutboxEntries } from './offlineCashReplay';

const OUTBOX_KEY = (restaurantId) => `oxsteed:pos-sync-outbox:${restaurantId}`;
const CASH_OUTBOX_KEY = (restaurantId) => `oxsteed:pos-cash-outbox:${restaurantId}`;
const MAX_OUTBOX = 50;

function readOutbox(restaurantId) {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY(restaurantId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOutbox(restaurantId, ops) {
  try {
    localStorage.setItem(OUTBOX_KEY(restaurantId), JSON.stringify(ops));
  } catch {
    // Local storage unavailable; the in-memory op is still acked best-effort.
  }
}

const cashQueue = restaurantId => durableQueue(CASH_OUTBOX_KEY(restaurantId), 'operationId');
function readCashOutbox(restaurantId) {
  try { return cashQueue(restaurantId).list(); } catch { return []; }
}
const operationId = (prefix) => `webpos-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export function cashOutboxStorageKey(restaurantId) {
  return CASH_OUTBOX_KEY(restaurantId);
}

export function usePosSync(restaurantId, enabled) {
  const [syncState, setSyncState] = useState({ status: 'healthy', operations: { failed_operations: 0, pending_operations: 0 } });
  const [outboxCount, setOutboxCount] = useState(0);
  const [cashEntries, setCashEntries] = useState([]);
  const [cashReceipt, setCashReceipt] = useState(null);
  const [cashCorrectionReview,setCashCorrectionReview]=useState(null);
  const [cashCorrectionResult,setCashCorrectionResult]=useState(null);
  const [cashCorrectionBusy,setCashCorrectionBusy]=useState(false);
  const [cashCorrectionError,setCashCorrectionError]=useState(false);
  const cashOutboxCount = cashEntries.length;
  const flushingCash = useRef(false);
  const restaurantRef = useRef(restaurantId);
  restaurantRef.current = restaurantId;

  const pollStatus = useCallback(async () => {
    if (!enabled) return;
    try {
      const { data } = await api.get(`/restaurants/${restaurantId}/pos/sync/status`);
      setSyncState({
        status: data?.status || 'healthy',
        operations: data?.operations || { failed_operations: 0, pending_operations: 0 },
      });
    } catch {
      // Status polling is advisory; the page works without it.
    }
  }, [restaurantId, enabled]);

  const ackOperations = useCallback(async (operations) => {
    if (!operations.length) return true;
    try {
      await api.post(`/restaurants/${restaurantId}/pos/sync/ack`, { operations });
      return true;
    } catch {
      // Will be retried from the outbox on reconnect.
      return false;
    }
  }, [restaurantId]);

  const flushOutbox = useCallback(async () => {
    const ops = readOutbox(restaurantId);
    if (!ops.length) return;
    try {
      await api.post(`/restaurants/${restaurantId}/pos/sync/ack`, { operations: ops });
      const acknowledged = new Set(ops.map(op => op.operationId));
      const remaining = readOutbox(restaurantId).filter(op => !acknowledged.has(op.operationId));
      writeOutbox(restaurantId, remaining);
      setOutboxCount(remaining.length);
    } catch {
      // Still offline; keep the outbox.
    }
    pollStatus();
  }, [restaurantId, pollStatus]);

  const replayCashEntry = useCallback(async (entry) => {
    const identity=cashCorrectionIdentity(entry);
    if(!identity) throw new Error('Unverified cash intent; receipt proof is required');
    // No new order creation, repricing, shift movement or actor change.
    await api.post(`/restaurants/${restaurantId}/pos/orders/${identity.orderId}/payments`, {
      ...entry.paymentPayload, amountCents: identity.amountCents, offlineCashEvidence:identity,
    }, { headers:{'X-OxSteed-Offline-Operator':identity.originalActorId} });
  }, [restaurantId]);

  const flushCashOutbox = useCallback(async () => {
    if (flushingCash.current || !navigator.onLine) return;
    flushingCash.current = true;
    try {
      await flushDurableCashQueue(cashQueue(restaurantId), CASH_OUTBOX_KEY(restaurantId), replayCashEntry);
      setCashEntries(readCashOutbox(restaurantId));
    } catch {
      // Storage failure leaves unacknowledged work intact for retry.
    } finally {
      flushingCash.current = false;
      pollStatus();
    }
  }, [restaurantId, pollStatus, replayCashEntry]);

  const retryHeldCash=useCallback(async entry=>{
    if(flushingCash.current||!navigator.onLine||!entry?.hold?.held)return;
    flushingCash.current=true;
    setCashCorrectionError(false);
    try{
      await withQueueReplayLock(CASH_OUTBOX_KEY(restaurantId),async()=>{
        const queue=cashQueue(restaurantId);
        const current=queue.list().find(candidate=>candidate.operationId===entry.operationId);
        if(!current?.hold?.held)return;
        await replayCashEntry(current);
        queue.remove(current);
      },()=>{throw Error('Cash queue busy');});
    }catch{setCashCorrectionError(true);}
    finally{setCashEntries(readCashOutbox(restaurantId));flushingCash.current=false;pollStatus();}
  },[restaurantId,replayCashEntry,pollStatus]);

  const verifyCashReceipt = useCallback(async entry => {
    if (flushingCash.current || !navigator.onLine) return;
    flushingCash.current = true;
    setCashReceipt(null);
    try {
      await withQueueReplayLock(CASH_OUTBOX_KEY(restaurantId), async () => {
        const queue = cashQueue(restaurantId);
        // An unresolved earlier sale retains FIFO precedence.
        if (!queue.list().some(candidate=>candidate.operationId===entry.operationId)) return;
        const {data} = await api.post(`/restaurants/${restaurantId}/pos/sync/cash-receipt`, {
          paymentKey: entry.paymentPayload?.idempotencyKey,
          clientOrderId: entry.clientOrderId || entry.orderPayload?.client_order_id,
          orderId: entry.orderId,
          shiftId: entry.paymentPayload?.shiftId,
        });
        if (data?.verified === true && data.orderId && data.paymentId) {
          queue.remove(entry);
          setCashReceipt({ verified:true, orderId:data.orderId, paymentId:data.paymentId });
        } else setCashReceipt({ verified:false });
      }, () => {});
    } catch { setCashReceipt({verified:false}); }
    finally {
      setCashEntries(readCashOutbox(restaurantId));
      flushingCash.current = false;
      pollStatus();
    }
  }, [restaurantId,pollStatus]);

  const holdCashForReview=useCallback(async entry=>{
    if(flushingCash.current||!navigator.onLine||entry?.permanentRefusal!=='open_pos_shift_required')return false;
    flushingCash.current=true;
    setCashCorrectionError(false);
    try{
      await withQueueReplayLock(CASH_OUTBOX_KEY(restaurantId),async()=>{
        const queue=cashQueue(restaurantId);
        const current=queue.list().find(candidate=>candidate.operationId===entry.operationId);
        const identity=cashCorrectionIdentity(current);
        if(!identity||current.permanentRefusal!=='open_pos_shift_required')throw Error('No definitive refusal');
        const {data}=await api.post(`/restaurants/${restaurantId}/pos/sync/cash-corrections/hold`,identity);
        if(data?.hold?.held!==true||!data.hold.managerId||!matchesCashCorrection(data.hold,identity))throw Error('Hold not authorized');
        queue.put({...current,hold:data.hold});
      },()=>{throw Error('Cash queue busy');});
      return true;
    }catch{setCashCorrectionError(true);return false;}
    finally{setCashEntries(readCashOutbox(restaurantId));flushingCash.current=false;}
  },[restaurantId]);

  const reviewCashCorrection=useCallback(async entry=>{
    const identity=cashCorrectionIdentity(entry);
    if(!identity||flushingCash.current||!navigator.onLine)return;
    setCashCorrectionBusy(true);setCashCorrectionError(false);setCashCorrectionReview(null);setCashCorrectionResult(null);
    flushingCash.current=true;
    try{
      await withQueueReplayLock(CASH_OUTBOX_KEY(restaurantId),async()=>{
        const queue=cashQueue(restaurantId);
        if(!queue.list().some(candidate=>candidate.operationId===entry.operationId))throw new Error('Cash queue changed');
        const {data}=await api.post(`/restaurants/${restaurantId}/pos/sync/cash-corrections/preview`,identity);
        if(data?.corrected===true&&data.correction?.correctionId&&matchesCashCorrection(data.correction,identity)){
          // Durable correction proof, never labelled a receipt.
          queue.remove(entry);setCashCorrectionResult(data.correction);
        }else if(data?.corrected===false&&matchesCashCorrection(data.review,identity)){
          setCashCorrectionReview({operationId:entry.operationId,identity,review:data.review});
        }else throw new Error('Unverified correction review');
      },()=>{throw new Error('Cash queue busy');});
    }catch{setCashCorrectionError(true);}
    finally{setCashEntries(readCashOutbox(restaurantId));setCashCorrectionBusy(false);flushingCash.current=false;}
  },[restaurantId]);

  const confirmCashCorrection=useCallback(async()=>{
    const pending=cashCorrectionReview;
    if(!pending||flushingCash.current||!navigator.onLine)return;
    setCashCorrectionBusy(true);setCashCorrectionError(false);flushingCash.current=true;
    try{
      await withQueueReplayLock(CASH_OUTBOX_KEY(restaurantId),async()=>{
        const queue=cashQueue(restaurantId);const entry=queue.list().find(candidate=>candidate.operationId===pending.operationId);
        if(entry?.operationId!==pending.operationId||!matchesCashCorrection(pending.review,cashCorrectionIdentity(entry)))throw new Error('Cash queue changed');
        const {review,identity}=pending;
        const {data}=await api.post(`/restaurants/${restaurantId}/pos/sync/cash-corrections`,{
          ...identity,countedCents:review.countedCents,expectedCents:review.expectedCents,
          overageCents:review.overageCents,priorCorrectionsCents:review.priorCorrectionsCents,
          reasonCode:'verified_closed_drawer_cash_overage',countReviewed:true,cashTenderVerified:true,
        });
        if(data?.corrected!==true||!data.correction?.correctionId||!matchesCashCorrection(data.correction,identity))throw new Error('Missing correction acknowledgement');
        queue.remove(entry);setCashCorrectionResult(data.correction);setCashCorrectionReview(null);
      },()=>{throw new Error('Cash queue busy');});
    }catch{setCashCorrectionError(true);setCashCorrectionReview(null);}
    finally{setCashEntries(readCashOutbox(restaurantId));setCashCorrectionBusy(false);flushingCash.current=false;pollStatus();}
  },[restaurantId,cashCorrectionReview,pollStatus]);

  const queueOfflineCashCheckout = useCallback((payload) => {
    if (!payload || payload.method !== 'cash' || !payload.paymentPayload?.idempotencyKey || payload.orderPayload?.approval_pin || payload.orderPayload?.approvalPin) return false;
    const entry = {
      operationId: `cash:${payload.paymentPayload.idempotencyKey}`,
      createdAt: new Date().toISOString(),
      attempts: 0,
      orderId: payload.orderId || null,
      orderTotalCents: payload.orderTotalCents || null,
      orderPayload: null,
      clientOrderId:payload.clientOrderId,
      originalActorId:payload.originalActorId,
      currencyCode:payload.currencyCode,
      confirmedTender:payload.confirmedTender===true,
      paymentPayload: payload.paymentPayload,
    };
    if(!cashCorrectionIdentity(entry))return false;
    try {
      const queue = cashQueue(restaurantId);
      const existing = queue.list();
      if (existing.some(candidate => candidate.paymentPayload?.idempotencyKey === entry.paymentPayload.idempotencyKey)) return true;
      if (existing.length >= MAX_OUTBOX) return false;
      queue.put(entry);
      setCashEntries(queue.list());
    } catch { return false; }
    return true;
  }, [restaurantId]);

  const reportFailedOperation = useCallback((operationType, errorMessage) => {
    const op = {
      operationId: operationId('failed'),
      operationType,
      entityType: 'pos_mutation',
      status: 'failed',
      errorCode: 'client_mutation_failed',
      errorMessage: String(errorMessage || 'POS mutation failed').slice(0, 1000),
      payload: { reportedBy: 'web_pos', restaurantId: String(restaurantId) },
    };
    const ops = [...readOutbox(restaurantId), op];
    writeOutbox(restaurantId, ops);
    setOutboxCount(ops.length);
    // Report immediately when online; otherwise it flushes on reconnect.
    if (navigator.onLine) {
      ackOperations([op]).then((ok) => {
        if (!ok) return;
        const remaining = readOutbox(restaurantId).filter((o) => o.operationId !== op.operationId);
        writeOutbox(restaurantId, remaining);
        setOutboxCount(remaining.length);
      });
    }
  }, [restaurantId, ackOperations]);

  useEffect(() => {
    setCashCorrectionReview(null);setCashCorrectionResult(null);setCashCorrectionError(false);
  }, [restaurantId,enabled]);

  useEffect(() => {
    if (!enabled) return;
    setOutboxCount(readOutbox(restaurantId).length);
    setCashEntries(readCashOutbox(restaurantId));
    pollStatus();
    if (navigator.onLine) flushCashOutbox();
    // Cost audit 2026-11-13 P5: the 30s status poll used to run with the
    // tab hidden. It now skips hidden tabs and refreshes once on return
    // to visible; the online flush is unaffected.
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') pollStatus(); }, 30000);
    const onOnline = () => { flushOutbox(); flushCashOutbox(); };
    const onStorage = () => setCashEntries(readCashOutbox(restaurantId));
    window.addEventListener('storage', onStorage);
    const onVisible = () => { if (document.visibilityState === 'visible') pollStatus(); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, restaurantId, pollStatus, flushOutbox, flushCashOutbox]);

  const degraded = syncState.status === 'degraded' || syncState.status === 'error'
    || Number(syncState.operations?.failed_operations || 0) > 0
    || Number(syncState.operations?.pending_operations || 0) > 0
    || outboxCount > 0 || cashOutboxCount > 0;

  return {
    syncStatus: syncState.status,
    failedOperations: Number(syncState.operations?.failed_operations || 0),
    pendingOperations: Number(syncState.operations?.pending_operations || 0),
    outboxCount: outboxCount + cashOutboxCount,
    offlineCashCount: cashOutboxCount,
    cashEntries,
    retryCash: flushCashOutbox,holdCashForReview,retryHeldCash,
    verifyCashReceipt,
    cashReceipt,
    reviewCashCorrection,confirmCashCorrection,cashCorrectionReview,cashCorrectionResult,cashCorrectionBusy,cashCorrectionError,
    cancelCashCorrection:()=>setCashCorrectionReview(null),
    degraded,
    reportFailedOperation,
    queueOfflineCashCheckout,
    refreshSyncStatus: pollStatus,
  };
}

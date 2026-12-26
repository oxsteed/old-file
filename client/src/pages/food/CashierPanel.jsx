// Group 13 Slice 4g: the cashier surface on the OxSteed Credit kiosk.
// One panel for the whole cluster: 681 location picker, 684 transaction
// lookup, 683 authorized transaction view, 682 shift summary, 685 shift
// closeout checklist. Device-authenticated; every read is scoped to the
// paired device server-side, and the panel shows only what the device is
// authorized for. No money moves here.
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatFoodMoney } from "../../api/food";
import TenantIdentity, { PoweredByOxSteed } from "../../components/TenantIdentity";
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import './RestaurantPOSExperience.css';
import {
  getCashierLocations,
  listCashierTransactions,
  openCashierShift,
  getCurrentCashierShift,
  updateCashierShiftLocation,
  closeCashierShift,
  createDeviceStaffSession,
  readKioskStaffSession,
  saveKioskStaffSession,
  getCashierReconciliationSummary,
  listCashierReconciliationExceptions,
  addCashierReconciliationAnnotation,
  getCashierPeriodClose,
  recordCashierPeriodClose,
  downloadCashierReconciliationExport,
} from "../../restaurantScreens/api";
import LocationReconciliationSection from "../../components/credit/LocationReconciliationSection";
import {
  isStaffSessionRequired,
  staffSessionErrorCode,
  withStaffPinRetry,
} from "../../utils/cashierStaffPin";

function TransactionRow({ transaction: tx, t }) {
  return (
    <li>
      <div>
        <strong>{t(`cashier.type${tx.kind === "cash_out" ? "CashOut" : tx.kind === "refund" ? "Refund" : "Redemption"}`)}</strong>
        {tx.orderId && ` · ${t("cashier.orderLabel", { id: tx.orderId })}`}
        {tx.queueNumber != null && ` · ${t("cashier.queueLabel", { number: tx.queueNumber })}`}
        {tx.cardLast4 && ` · ${t("cashier.cardLabel", { last4: tx.cardLast4 })}`}
        <div className="fd-cashier-note">
          {new Date(tx.createdAt).toLocaleString()}
          {tx.status !== "posted" ? ` · ${tx.status}` : ""}
        </div>
      </div>
      <strong>{formatFoodMoney(tx.amountCents, tx.currencyCode)}</strong>
    </li>
  );
}

export default function CashierPanel({
  restaurantId,
  restaurant,
  device,
  pickedLocationId,
  onPickLocation,
  onClose,
}) {
  const { t } = useTranslation("credit");
  const mountedRef = useRef(true);
  const [locations, setLocations] = useState(null);
  const [defaultLocationId, setDefaultLocationId] = useState(null);
  const [error, setError] = useState(null);
  // 682: the cashier shift and its derived summary.
  const [shiftData, setShiftData] = useState(null);
  const [shiftLoading, setShiftLoading] = useState(true);
  const [shiftError, setShiftError] = useState(null);
  const [openingShift, setOpeningShift] = useState(false);
  // G13-B3: physical cash counted in the cassette at open and at close.
  // Both are optional; the server skips the physical leg when either is
  // missing instead of inventing a count. Dollars in, cents to the API.
  const [openingCash, setOpeningCash] = useState("");
  const [physicalCash, setPhysicalCash] = useState("");
  // 685: the closeout of the shift just closed (the live checklist rides
  // on shiftData.checklist while the shift is open).
  const [closedShift, setClosedShift] = useState(null);
  const [closingShift, setClosingShift] = useState(false);
  // Slice B RC-20: the cashier of record. The kiosk has no signed-in
  // account, so the cashier unlocks with their staff PIN and the token
  // rides the shift open/close calls. Without it the server refuses to
  // open or close a shift, and money cannot move without an open shift.
  const [staffSession, setStaffSession] = useState(() => readKioskStaffSession(device));
  const [staffPin, setStaffPin] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [staffError, setStaffError] = useState(null);

  // D-2094: PIN prompt for an action the server refused with a
  // staff-session 401 (missing or expired session). The prompt PIN
  // lives only in this state, is cleared on submit, cancel, close,
  // and unmount, and is never stored or logged; only the session
  // token the server returns is kept, as with the inline sign-in.
  const [pinPromptOpen, setPinPromptOpen] = useState(false);
  const [pinPromptPin, setPinPromptPin] = useState("");
  const [pinPromptError, setPinPromptError] = useState(null);
  const [pinPromptSubmitting, setPinPromptSubmitting] = useState(false);
  const pinPromptRef = useRef(null);
  // Sweep C-3: focus trap for the PIN modal, mirroring the credit
  // dialog trap (useCreditDialogFocusTrap): Tab wraps inside the
  // dialog, Escape cancels, and focus returns to the opener.
  const pinPromptDialogRef = useRef(null);
  const pinPromptOpenerRef = useRef(null);

  const staffPinErrorKey = (err) => {
    const code = staffSessionErrorCode(err);
    if (code === "pin_locked") return "staffPinLocked";
    if (code === "staff_not_member") return "staffPinNotMember";
    return "staffInvalidPin";
  };

  const signInWithPin = async (pin) => {
    const data = await createDeviceStaffSession(restaurantId, device, pin);
    const next = {
      token: data?.token || data?.sessionToken || data?.staffSession?.token || null,
      expiresAt: data?.expiresAt || data?.staffSession?.expiresAt || null,
      staff: data?.staff || data?.staffSession?.staff || null,
    };
    if (!next.token || !next.expiresAt) throw new Error("staff_session");
    saveKioskStaffSession(device, next);
    setStaffSession(next);
    return next;
  };

  const handleStaffSignIn = async () => {
    if (!staffPin || signingIn) return;
    setSigningIn(true);
    setStaffError(null);
    try {
      await signInWithPin(staffPin);
    } catch (err) {
      if (mountedRef.current) setStaffError(staffPinErrorKey(err));
    } finally {
      setStaffPin("");
      if (mountedRef.current) setSigningIn(false);
    }
  };

  const closePinPrompt = (token) => {
    const pending = pinPromptRef.current;
    pinPromptRef.current = null;
    setPinPromptOpen(false);
    setPinPromptPin("");
    setPinPromptError(null);
    setPinPromptSubmitting(false);
    const opener = pinPromptOpenerRef.current;
    pinPromptOpenerRef.current = null;
    if (opener && opener.isConnected) opener.focus();
    pending?.resolve(token || null);
  };

  // Ask for the PIN once; concurrent actions share the same prompt.
  // The stale session is dropped first so the inline sign-in state
  // and the stored token agree with the server refusal.
  const promptForStaffToken = () => {
    if (pinPromptRef.current) return pinPromptRef.current.promise;
    pinPromptOpenerRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    saveKioskStaffSession(device, null);
    setStaffSession(null);
    setPinPromptPin("");
    setPinPromptError(null);
    setPinPromptOpen(true);
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    pinPromptRef.current = { promise, resolve };
    return promise;
  };

  const submitPinPrompt = async () => {
    if (!pinPromptPin || pinPromptSubmitting) return;
    setPinPromptSubmitting(true);
    setPinPromptError(null);
    try {
      const session = await signInWithPin(pinPromptPin);
      closePinPrompt(session.token);
    } catch (err) {
      if (mountedRef.current) {
        setPinPromptError(staffPinErrorKey(err));
        setPinPromptPin("");
        setPinPromptSubmitting(false);
      }
    }
  };

  // Run a cashier action; on a staff-session 401 prompt for the PIN
  // and retry once with the fresh token (see utils/cashierStaffPin).
  const runWithPinRetry = (run) => withStaffPinRetry(run, promptForStaffToken, staffSession?.token);

  // Closing the panel clears any entered PIN and cancels a pending
  // prompt so no action retries behind the user.
  const handleClose = () => {
    setStaffPin("");
    closePinPrompt(null);
    onClose();
  };
  useEffect(() => () => {
    const pending = pinPromptRef.current;
    pinPromptRef.current = null;
    pending?.resolve(null);
  }, []);

  // Sweep C-3: while the PIN prompt is open, keep keyboard focus
  // inside it. Document-level capture (the AttentionModal pattern) so
  // Escape and Tab are honored even if focus slips outside the dialog.
  useEffect(() => {
    if (!pinPromptOpen) return undefined;
    const dialog = pinPromptDialogRef.current;
    if (!dialog) return undefined;
    const getFocusable = () => [...dialog.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.getClientRects().length > 0);
    const focusable = getFocusable();
    (focusable[0] || dialog).focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePinPrompt(null);
        return;
      }
      if (event.key !== "Tab") return;
      const currentFocusable = getFocusable();
      if (!currentFocusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = currentFocusable[0];
      const last = currentFocusable[currentFocusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
    // closePinPrompt only touches refs and state setters, so the
    // closure captured when the prompt opens stays correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinPromptOpen]);

  const handleStaffLock = () => {
    saveKioskStaffSession(device, null);
    setStaffSession(null);
    setStaffPin("");
    setStaffError(null);
  };

  // D-2094: a staff-session 401 that survives the PIN prompt (the
  // cashier cancelled, or the retry was refused again) drops the
  // stale session and says why, instead of failing silently with
  // the PIN form hidden behind a session the server rejected.
  const shiftErrorKeyFor = (err) => {
    if (err?.response?.status === 401) {
      saveKioskStaffSession(device, null);
      setStaffSession(null);
    }
    return isStaffSessionRequired(err) ? "staffSessionRequired" : "error";
  };

  const parseCashToCents = (value) => {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) return null;
    const parsed = Number.parseFloat(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Math.round(parsed * 100);
  };

  const handleCloseShift = async () => {
    const shift = shiftData?.shift;
    if (!shift || shift.status !== "open") return;
    setClosingShift(true);
    setShiftError(null);
    try {
      const result = await runWithPinRetry((staffSessionToken) => closeCashierShift(restaurantId, device, shift.id, {
        physicalCashRemainingCents: parseCashToCents(physicalCash),
      }, { staffSessionToken }));
      if (!mountedRef.current) return;
      setClosedShift(result);
      setPhysicalCash("");
      await loadCurrentShift();
    } catch (err) {
      if (mountedRef.current) {
        setShiftError(shiftErrorKeyFor(err));
      }
    } finally {
      if (mountedRef.current) setClosingShift(false);
    }
  };

  const loadCurrentShift = async () => {
    setShiftLoading(true);
    setShiftError(null);
    try {
      setShiftData(await getCurrentCashierShift(restaurantId, device));
    } catch {
      if (mountedRef.current) setShiftError("error");
    } finally {
      if (mountedRef.current) setShiftLoading(false);
    }
  };

  const handlePickLocation = async (next) => {
    onPickLocation(next);
    // The pick commits onto the open shift when there is one (682); with
    // no open shift the pick is remembered and sent when the shift opens.
    if (shiftData?.shift?.status === "open") {
      try {
        const data = await updateCashierShiftLocation(restaurantId, device, next);
        if (mountedRef.current) setShiftData((prev) => ({ ...prev, shift: data.shift }));
      } catch {
        if (mountedRef.current) setShiftError("error");
      }
    }
  };

  const handleOpenShift = async () => {
    setOpeningShift(true);
    setShiftError(null);
    try {
      const data = await runWithPinRetry((staffSessionToken) => openCashierShift(restaurantId, device, {
        locationId: pickedLocationId ?? defaultLocationId,
        openingCashCents: parseCashToCents(openingCash),
      }, { staffSessionToken }));
      if (mountedRef.current) {
        setShiftData({ shift: data.shift, summary: null });
        setOpeningCash("");
        await loadCurrentShift();
      }
    } catch (err) {
      if (mountedRef.current) {
        setShiftError(shiftErrorKeyFor(err));
      }
    } finally {
      if (mountedRef.current) setOpeningShift(false);
    }
  };
  // 684: transaction lookup.
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [results, setResults] = useState(null);
  const [resultTotal, setResultTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);

  // 683: the authorized-transaction list loads unfiltered when the panel
  // opens; the 684 lookup filters on top of the same read.
  const loadTransactions = async (params) => {
    setSearching(true);
    setSearchError(null);
    try {
      const data = await listCashierTransactions(restaurantId, device, params);
      if (!mountedRef.current) return;
      setResults(data.transactions || []);
      setResultTotal(data.total ?? (data.transactions || []).length);
    } catch {
      if (!mountedRef.current) return;
      setSearchError("error");
      setResults(null);
    } finally {
      if (mountedRef.current) setSearching(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    loadTransactions({});
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, device]);

  const runSearch = async () => {
    const params = {};
    const trimmed = query.trim();
    if (trimmed) params.q = trimmed;
    if (type) params.type = type;
    if (amount.trim()) {
      const cents = Math.round(Number.parseFloat(amount) * 100);
      if (!Number.isSafeInteger(cents) || cents <= 0) {
        setSearchError("error");
        return;
      }
      params.amountCents = cents;
    }
    if (date) params.date = date;
    await loadTransactions(params);
  };

  const clearSearch = () => {
    setQuery("");
    setType("");
    setAmount("");
    setDate("");
    loadTransactions({});
  };

  useEffect(() => {
    let live = true;
    setError(null);
    getCashierLocations(restaurantId, device)
      .then((data) => {
        if (!live) return;
        setLocations(data.locations || []);
        setDefaultLocationId(data.defaultLocationId ?? null);
      })
      .catch(() => {
        if (live) setError("error");
      });
    return () => {
      live = false;
    };
  }, [restaurantId, device]);

  useEffect(() => {
    mountedRef.current = true;
    loadCurrentShift();
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, device]);

  const activeLocationId = pickedLocationId ?? defaultLocationId;
  const activeLocation = (locations || []).find((location) => location.id === activeLocationId);

  return (
    <div className="food-experience food-experience--device fd-screen fd-cashier-workspace" data-track-private>
      <div className="fd-cashier-panel">
        <div className="fd-screen-header">
          <TenantIdentity name={restaurant?.display_name || restaurant?.name} logoUrl={restaurant?.logo_url} workspaceLabel={t("cashier.title")} accentHex={restaurant?.brand_accent_hex}>
            {activeLocation?.name && <p className="fd-cashier-note">{activeLocation.name}</p>}
          </TenantIdentity>
          <button
            type="button"
            className="fd-btn fd-btn-secondary fd-btn-sm"
            onClick={handleClose}
            data-track="ui.e23c624842.12"
          >
            {t("cashier.close")}
          </button>
        </div>

        <section className="fd-cashier-section" aria-labelledby="fd-cashier-location">
          <h3 id="fd-cashier-location">{t("cashier.locationLabel")}</h3>
          {error && <p role="alert">{t(`cashier.${error}`)}</p>}
          {!locations && !error && <p>{t("cashier.loading")}</p>}
          {locations && (
            <>
              <div className="fd-field">
                <select
                  id="fd-cashier-location-select"
                  value={activeLocationId ?? ""}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isSafeInteger(next) && next > 0) handlePickLocation(next);
                  }}
                  disabled={locations.length <= 1}
                  aria-label={t("cashier.locationLabel")}
                >
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                      {location.isPaired ? ` (${t("cashier.locationPaired")})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <p className="fd-cashier-note">{t("cashier.locationHint")}</p>
            </>
          )}
        </section>

        <section className="fd-cashier-section" aria-labelledby="fd-cashier-shift">
          <h3 id="fd-cashier-shift">{t("cashier.shiftTitle")}</h3>
          {!staffSession && (
            <>
              <p className="fd-cashier-note">{t("cashier.staffSignInRequired")}</p>
              <div className="fd-field">
                <label htmlFor="fd-cashier-staff-pin">{t("cashier.staffPinLabel")}</label>
                <input
                  id="fd-cashier-staff-pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={staffPin}
                  onChange={(event) => setStaffPin(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") handleStaffSignIn(); }}
                  placeholder={t("cashier.staffPinPlaceholder")}
                />
              </div>
              {staffError && <p role="alert">{t(`cashier.${staffError}`)}</p>}
              <div className="fd-cashier-row">
                <button
                  type="button"
                  className="fd-btn"
                  onClick={handleStaffSignIn}
                  disabled={signingIn || !staffPin}
                >
                  {t("cashier.staffSignIn")}
                </button>
              </div>
            </>
          )}
          {staffSession && (
            <p className="fd-cashier-note">
              {t("cashier.staffSignedInAs", { name: staffSession.staff?.label || staffSession.staff?.roleLabel || "" })}
              {" · "}
              <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={handleStaffLock}>
                {t("cashier.staffLock")}
              </button>
            </p>
          )}
          {shiftError && <p role="alert">{t(`cashier.${shiftError}`)}</p>}
          {shiftLoading && <p>{t("cashier.loading")}</p>}
          {!shiftLoading && !shiftError && !shiftData?.shift && (
            <>
              <p className="fd-cashier-note">{t("cashier.noShift")}</p>
              <div className="fd-field">
                <label htmlFor="fd-cashier-opening-cash">{t("cashier.openingCashLabel")}</label>
                <input
                  id="fd-cashier-opening-cash"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={openingCash}
                  onChange={(event) => setOpeningCash(event.target.value)}
                  placeholder={t("cashier.openingCashPlaceholder")}
                />
              </div>
              {staffSession && (
                <button
                  type="button"
                  className="fd-btn"
                  onClick={handleOpenShift}
                  disabled={openingShift}
                  data-track="ui.e23c624842.18"
                >
                  {t("cashier.openShift")}
                </button>
              )}
            </>
          )}
          {!shiftLoading && !shiftError && shiftData?.shift && (
            <>
              <p>
                <strong>{t("cashier.shiftOpen")}</strong>
                {` · ${t("cashier.shiftOpenedAt", { date: new Date(shiftData.shift.openedAt).toLocaleString() })}`}
                {shiftData.shift.openedByName
                  ? ` · ${t("cashier.shiftOpenedBy", { name: shiftData.shift.openedByName })}`
                  : ""}
                {shiftData.shift.locationId != null && activeLocation
                  ? ` · ${t("cashier.shiftLocation")}: ${activeLocation.name}`
                  : ""}
              </p>
              {shiftData.summary && (
                <>
                  <h3>{t("cashier.summaryTitle")}</h3>
                  <div className="fd-cashier-metrics"><p>{t("cashier.transactionCount", { count: shiftData.summary.transactionCount })}</p>
                  <p>{t("cashier.redemptionTotal", { count: shiftData.summary.redemptionCount, amount: formatFoodMoney(shiftData.summary.redemptionCents, shiftData.summary.currencyCode) })}</p>
                  <p>{t("cashier.cashOutTotal", { count: shiftData.summary.cashOutCount, amount: formatFoodMoney(shiftData.summary.cashOutCents, shiftData.summary.currencyCode) })}</p>
                  <p>{t("cashier.refundTotal", { count: shiftData.summary.refundCount, amount: formatFoodMoney(shiftData.summary.refundCents, shiftData.summary.currencyCode) })}</p></div>
                </>
              )}
              <div className="fd-cashier-row">
                <button
                  type="button"
                  className="fd-btn fd-btn-secondary"
                  onClick={loadCurrentShift}
                  disabled={shiftLoading}
                  data-track="ui.e23c624842.19"
                >
                  {t("cashier.refresh")}
                </button>
              </div>
            </>
          )}
        </section>

        <section className="fd-cashier-section" aria-labelledby="fd-cashier-closeout">
          <h3 id="fd-cashier-closeout">{t("cashier.closeoutTitle")}</h3>
          {closedShift && (
            <>
              <p>
                <strong>{t("cashier.shiftClosed")}</strong>
                {` · ${t("cashier.shiftClosedAt", { date: new Date(closedShift.shift.closedAt).toLocaleString() })}`}
                {closedShift.shift.closedByName
                  ? ` · ${t("cashier.shiftClosedBy", { name: closedShift.shift.closedByName })}`
                  : ""}
              </p>
              {!closedShift.allPassed && (
                <p>{t("cashier.closeoutFailedNote", { count: closedShift.checklist.filter((item) => !item.passed).length })}</p>
              )}
            </>
          )}
          {shiftData?.shift?.status === "open" && shiftData.checklist && (
            <>
              <ul className="fd-cashier-list">
                {shiftData.checklist.map((item) => (
                  <li key={item.key} className={item.passed ? "fd-cashier-check-pass" : "fd-cashier-check-fail"}>
                    <span>{t(`cashier.checklist${item.key === "transactions_accounted" ? "TransactionsAccounted" : item.key === "no_open_holds" ? "NoOpenHolds" : "CashOutReconciled"}`)}</span>
                    <strong>{item.passed ? t("cashier.checkPassed") : t("cashier.checkFailed")}</strong>
                    {item.key === "cash_out_reconciled" && item.detail && (
                      <div className="fd-cashier-note">
                        {t("cashier.dispenseConfirmed", { amount: formatFoodMoney(item.detail.confirmedDispensedCents ?? 0, shiftData.summary?.currencyCode || "USD") })}
                        {` · ${t("cashier.dispenseReversed", { amount: formatFoodMoney(item.detail.reversedCents ?? 0, shiftData.summary?.currencyCode || "USD") })}`}
                        {(item.detail.unconfirmedCount ?? 0) > 0
                          ? ` · ${t("cashier.dispenseUnconfirmed", { count: item.detail.unconfirmedCount })}`
                          : ""}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="fd-field">
                <label htmlFor="fd-cashier-physical-cash">{t("cashier.physicalCashLabel")}</label>
                <input
                  id="fd-cashier-physical-cash"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={physicalCash}
                  onChange={(event) => setPhysicalCash(event.target.value)}
                  placeholder={t("cashier.openingCashPlaceholder")}
                />
                <p className="fd-cashier-note">{t("cashier.physicalCashHelp")}</p>
              </div>
              <div className="fd-cashier-row">
                <button
                  type="button"
                  className="fd-btn"
                  onClick={handleCloseShift}
                  disabled={closingShift}
                  data-track="ui.e23c624842.20"
                >
                  {t("cashier.closeShift")}
                </button>
              </div>
            </>
          )}
          {closedShift && (
            <ul className="fd-cashier-list">
              {closedShift.checklist.map((item) => (
                <li key={item.key} className={item.passed ? "fd-cashier-check-pass" : "fd-cashier-check-fail"}>
                  <span>{t(`cashier.checklist${item.key === "transactions_accounted" ? "TransactionsAccounted" : item.key === "no_open_holds" ? "NoOpenHolds" : "CashOutReconciled"}`)}</span>
                  <strong>{item.passed ? t("cashier.checkPassed") : t("cashier.checkFailed")}</strong>
                </li>
              ))}
            </ul>
          )}
          {!shiftData?.shift && !closedShift && (
            <p className="fd-cashier-note">{t("cashier.noShift")}</p>
          )}
        </section>

        <section className="fd-cashier-section" aria-labelledby="fd-cashier-reconciliation">
          <LocationReconciliationSection
            t={t}
            formatMoney={formatFoodMoney}
            locationId={activeLocationId}
            locations={locations}
            onPickLocation={handlePickLocation}
            fetchers={{
              getSummary: (params) => getCashierReconciliationSummary(restaurantId, device, params),
              listExceptions: (params) => listCashierReconciliationExceptions(restaurantId, device, params),
              addAnnotation: (exceptionId, body) => runWithPinRetry((staffSessionToken) => addCashierReconciliationAnnotation(restaurantId, device, exceptionId, body, { staffSessionToken })),
              getPeriodClose: (params) => getCashierPeriodClose(restaurantId, device, params),
              recordPeriodClose: (params) => runWithPinRetry((staffSessionToken) => recordCashierPeriodClose(restaurantId, device, params, { staffSessionToken })),
              downloadExport: (params) => runWithPinRetry((staffSessionToken) => downloadCashierReconciliationExport(restaurantId, device, params, { staffSessionToken })),
            }}
            track={{
              refresh: "ui.e23c624842.21",
              export: "ui.e23c624842.22",
              recordReview: "ui.e23c624842.23",
              annotate: "ui.e23c624842.24",
            }}
          />
        </section>

        <section className="fd-cashier-section" aria-labelledby="fd-cashier-lookup">
          <h3 id="fd-cashier-lookup">{t("cashier.lookupTitle")}</h3>
          <div className="fd-field">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("cashier.searchPlaceholder")}
              aria-label={t("cashier.searchPlaceholder")}
              maxLength={120}
            />
          </div>
          <div className="fd-cashier-row">
            <div className="fd-field">
              <label htmlFor="fd-cashier-type">{t("cashier.typeLabel")}</label>
              <select
                id="fd-cashier-type"
                value={type}
                onChange={(event) => setType(event.target.value)}
              >
                <option value="">{t("cashier.typeAll")}</option>
                <option value="redemption">{t("cashier.typeRedemption")}</option>
                <option value="cash_out" title={t("cashier.cashOutHistoricalOnly")}>{t("cashier.typeCashOutHistorical")}</option>
                <option value="refund">{t("cashier.typeRefund")}</option>
              </select>
            </div>
            <div className="fd-field">
              <label htmlFor="fd-cashier-amount">{t("cashier.amountLabel")}</label>
              <input
                id="fd-cashier-amount"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="fd-field">
              <label htmlFor="fd-cashier-date">{t("cashier.dateLabel")}</label>
              <input
                id="fd-cashier-date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
          </div>
          <div className="fd-cashier-row">
            <button
              type="button"
              className="fd-btn"
              onClick={runSearch}
              disabled={searching}
              data-track="ui.e23c624842.15"
            >
              {t("cashier.search")}
            </button>
            <button
              type="button"
              className="fd-btn fd-btn-secondary"
              onClick={clearSearch}
              data-track="ui.e23c624842.16"
            >
              {t("cashier.clear")}
            </button>
            <button
              type="button"
              className="fd-btn fd-btn-secondary"
              onClick={() => loadTransactions({})}
              disabled={searching}
              data-track="ui.e23c624842.17"
            >
              {t("cashier.refresh")}
            </button>
          </div>
          {searchError && <p role="alert">{t(`cashier.${searchError}`)}</p>}
          {searching && <p>{t("cashier.loading")}</p>}
          {results && results.length === 0 && (
            <p className="fd-cashier-note">{t("cashier.noTransactions")}</p>
          )}
          {results && results.length > 0 && (
            <>
              <p className="fd-cashier-note">{t("cashier.resultsCount", { count: resultTotal })}</p>
              <ul className="fd-cashier-list">
                {results.map((tx) => (
                  <TransactionRow key={tx.id} transaction={tx} t={t} />
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
      {pinPromptOpen && (
        // Backdrop click is a pointer convenience only; keyboard users
        // get Escape via the document-capture focus trap above and the
        // labelled Cancel button inside the dialog.
        // a11y-ok: keyboard path is the focus trap Escape, not this div
        <div
          className="fd-modal-overlay"
          role="presentation"
          onClick={() => closePinPrompt(null)}
        >
          <div
            ref={pinPromptDialogRef}
            className="fd-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="fd-cashier-pin-prompt-title"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="fd-cashier-pin-prompt-title">{t("cashier.staffPinPromptTitle")}</h3>
            <p className="fd-cashier-note">{t("cashier.staffPinPromptBody")}</p>
            <div className="fd-field">
              <label htmlFor="fd-cashier-pin-prompt-pin">{t("cashier.staffPinLabel")}</label>
              <input
                id="fd-cashier-pin-prompt-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={pinPromptPin}
                onChange={(event) => setPinPromptPin(event.target.value.replace(/\D/g, "").slice(0, 12))}
                onKeyDown={(event) => { if (event.key === "Enter") submitPinPrompt(); }}
                placeholder={t("cashier.staffPinPlaceholder")}
              />
            </div>
            {pinPromptError && <p role="alert">{t(`cashier.${pinPromptError}`)}</p>}
            <div className="fd-pos-modal-actions">
              <button
                type="button"
                className="fd-btn fd-btn-secondary"
                onClick={() => closePinPrompt(null)}
                disabled={pinPromptSubmitting}
                data-track-private
              >
                {t("cashier.staffPinPromptCancel")}
              </button>
              <button
                type="button"
                className="fd-btn"
                onClick={submitPinPrompt}
                disabled={pinPromptSubmitting || pinPromptPin.length < 4}
                data-track-private
              >
                {t("cashier.staffPinPromptSubmit")}
              </button>
            </div>
          </div>
        </div>
      )}
      <PoweredByOxSteed />
    </div>
  );
}

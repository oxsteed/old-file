import React, { useEffect, useState } from "react";
import api from "../../api/axios";

export function permits(restaurant, code) {
  return (
    restaurant?.effective_role === "owner" ||
    restaurant?.permissions?.includes("*") ||
    restaurant?.permissions?.includes(code)
  );
}
export function requestIdentity() {
  return crypto.randomUUID();
}
export function useOperationStore(restaurant) {
  const [stores, setStores] = useState([]);
  const [locationId, setLocationId] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadCount, setReloadCount] = useState(0);
  const [brandAccess, setBrandAccess] = useState(false);
  useEffect(() => {
    let active = true;
    setStores([]);
    setLocationId("");
    setError(null);
    setLoading(true);
    api
      .get(`/restaurants/${restaurant.id}/operations/stores`)
      .then(({ data }) => {
        if (!active) return;
        setStores(data.stores || []);
        setBrandAccess(!!data.brandAccess);
        // Portal Phase 4: when mounted in the employee portal, the
        // portal's selected store wins over the primary store so
        // checklists never silently point at another store.
        setLocationId(
          String(
            (data.stores || []).find(
              (s) => String(s.id) === String(restaurant.selected_location_id || ""),
            )?.id ||
              (data.stores || []).find((s) => s.is_primary)?.id ||
              data.stores?.[0]?.id ||
              "",
          ),
        );
      })
      .catch((e) => {
        if (active) setError(e);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [restaurant.id, restaurant.selected_location_id, reloadCount]);
  const store = stores.find((s) => String(s.id) === locationId);
  return {
    stores, locationId, setLocationId, store, error, loading, brandAccess,
    reload: () => setReloadCount((count) => count + 1),
  };
}
export function OperationStorePicker({ t, selection }) {
  // Honest store state: loading, failed, and no-store are three
  // different facts. The old picker read "Loading" forever on error
  // or an empty store list, leaving every ops form unusable with no
  // explanation and no retry.
  const noStores = !selection.loading && !selection.error && !selection.stores.length;
  return (
    <div className="fd-field">
      <label>
        {t("restaurants.ops.shared.store")}
        <select
          value={selection.locationId}
          onChange={(e) => selection.setLocationId(e.target.value)}
          disabled={selection.loading || !selection.stores.length}
          aria-busy={selection.loading || undefined}
        >
          {!selection.stores.length && (
            <option value="">
              {selection.loading
                ? t("food.common.loading")
                : t("restaurants.ops.shared.noStores")}
            </option>
          )}
          {selection.stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {selection.error && (
        <span role="alert">
          {t("restaurants.ops.shared.loadError")}{" "}
          <button type="button" className="fd-btn fd-btn-sm" onClick={selection.reload} data-track="ui.710ae65a9d.1">
            {t("restaurants.ops.shared.retry")}
          </button>
        </span>
      )}
      {noStores && <span role="status">{t("restaurants.ops.shared.noStoresHint")}</span>}
    </div>
  );
}
export function localDate(timeZone = "UTC", now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}`;
}
export function localInput(iso, timeZone = "UTC") {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function storeInstant(value, timeZone = "UTC", endOfDay = false) {
  if (!value) return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(value) ||
    Number(value.slice(0, 4)) < 1
  )
    throw new Error("Invalid date");
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new Error("Invalid date");
  if (value.length === 10 && endOfDay) {
    const next = new Date(Date.parse(`${value}T00:00:00Z`) + 86400000)
      .toISOString()
      .slice(0, 10);
    return new Date(Date.parse(storeInstant(next, timeZone)) - 1).toISOString();
  }
  const local =
    value.length === 10
      ? `${value}T${endOfDay ? "23:59" : "00:00"}`
      : value.slice(0, 16);
  let instant = Date.parse(`${local}:00Z`);
  if (!Number.isFinite(instant)) throw new Error("Invalid date");
  for (let i = 0; i < 5; i += 1) {
    const projected = Date.parse(`${localInput(instant, timeZone)}:00Z`);
    const correction = Date.parse(`${local}:00Z`) - projected;
    if (!correction) {
      if (localInput(instant, timeZone) !== local)
        throw new Error("Invalid local time");
      return new Date(instant).toISOString();
    }
    instant += correction;
  }
  throw new Error("Invalid local time");
}

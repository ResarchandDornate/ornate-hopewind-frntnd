import { formatDistanceToNow } from "date-fns";

// Single source of truth for "what is this device's status right now?".
//
// The backend already computes `live_status` (live | recovering | unsynced |
// offline) from what it last received, which is strictly better information
// than anything the client can infer. This module trusts that value and only
// falls back when it is absent.

export function parseFaultBitmask(raw) {
  if (raw === null || raw === undefined || raw === "") return 0;
  // Number() handles both the canonical hex string ("0x0000001F" -> 31) and the
  // plain integers older records may carry.
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

export function isHwFault(device) {
  return device?.hw_fault === true || device?.hw_fault === 1;
}

export function hasActiveFault(device) {
  return parseFaultBitmask(device?.fault_bitmask) > 0 || isHwFault(device);
}

export function formatFaultBitmask(raw) {
  if (typeof raw === "string" && raw.trim().toLowerCase().startsWith("0x")) {
    return `0x${raw.trim().slice(2).toUpperCase()}`;
  }
  return `0x${parseFaultBitmask(raw).toString(16).toUpperCase().padStart(8, "0")}`;
}

// Statuses meaning "the device is talking to us right now" — as opposed to
// "valid, current data is landing", which is `isLive`.
export function isReporting(status) {
  return status === "live" || status === "recovering" || status === "unsynced";
}

// THE status rule, used on every page: Online ("live") when data arrived in the
// last 20 minutes, otherwise Offline. No other states are shown.
export const OFFLINE_AFTER_MS = 20 * 60 * 1000;

export function statusFromLastSeen(lastSeen, now = Date.now()) {
  const t = lastSeen ? new Date(lastSeen).getTime() : NaN;
  return Number.isFinite(t) && now - t < OFFLINE_AFTER_MS ? "live" : "offline";
}

// An inverter that keeps reporting but produces nothing (SolarEdge sends empty
// power all night) is offline too: online needs fresh data AND some generation
// (power > 0) within the same 20 minutes. Mirrors the backend's is_online.
export function generationStatus(readings, now = Date.now()) {
  const recent = (readings || []).filter((r) => {
    const t = r?.timestamp ? new Date(r.timestamp).getTime() : NaN;
    return Number.isFinite(t) && now - t < OFFLINE_AFTER_MS && !r.queued_offline;
  });
  return recent.some((r) => Number(r.power) > 0) ? "live" : "offline";
}

// Status of one datalogger from its inverters: offline when it has inverters
// and none of them is online (all asleep, stopped, or producing nothing).
export function statusFromUnits(unitCount, unitsOnline, fallback) {
  if (unitCount > 0 && unitsOnline != null) return unitsOnline > 0 ? "live" : "offline";
  return fallback;
}

export function computeStatus(device, reading) {
  return statusFromLastSeen(device?.last_heard_at || device?.last_seen || reading?.timestamp);
}

export function isLive(device, reading) {
  return computeStatus(device, reading) === "live";
}

export function formatLastSeen(iso) {
  if (!iso) return "—";
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return "—";
  }
}

"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { fetchPcs, fetchPcsCommands, fetchPcsFaults, fetchPcsFleet } from "@/lib/devicesApi";
import { queryKeys } from "@/lib/queryKeys";

// Same live interval as useDevices.js: the WebSocket normally invalidates
// first, and polling is the fallback a dropped socket degrades to. Short enough
// that the fallback is not obvious, long enough not to trip the API throttle.
const LIVE_REFETCH_MS = 15000;

/** Every PCS unit across the user's loggers - one row per (logger, pcs_id). */
export function usePcsFleet() {
  return useQuery({
    queryKey: queryKeys.pcs.fleet,
    queryFn: fetchPcsFleet,
    refetchInterval: LIVE_REFETCH_MS,
  });
}

/**
 * Units (with each one's latest reading) for one logger - the live part of the
 * detail page. Asks for the shortest range and a one-row page, so this call
 * never drags a series along: the series has its own query (usePcsSeries).
 * Refreshes every 15 s and on every socket nudge; with no ?interval the backend
 * only counts the last 24 h and slices one row, which is cheap.
 */
export function usePcsUnits(deviceId, { enabled = true } = {}) {
  const params = { range: "24h", page_size: 1 };
  return useQuery({
    queryKey: queryKeys.pcs.detail(deviceId, params),
    queryFn: () => fetchPcs(deviceId, params),
    enabled: Boolean(deviceId) && enabled,
    refetchInterval: LIVE_REFETCH_MS,
  });
}

/**
 * Trend series for one unit. keepPreviousData so switching the range or the
 * unit keeps the old charts on screen until the new series lands, instead of
 * collapsing the whole page into a spinner for a second.
 *
 * Only the 24 h view auto-refreshes. A 7- or 30-day request makes the backend
 * read every row in the range (thinning happens in Python after the scan) - a
 * 1-minute logger over 30 days is ~43,000 rows of JSON per request, on the
 * memory-starved Mac mini database. Fifteen fresh minutes do not change a
 * month-long chart visibly, so those ranges load once per range/unit choice
 * (and on window focus). Kept off the "pcs" key root, so the socket's
 * per-batch invalidation does not refetch it either.
 */
export function usePcsSeries(deviceId, params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: queryKeys.pcsSeries(deviceId, params),
    queryFn: () => fetchPcs(deviceId, params),
    enabled: Boolean(deviceId) && enabled,
    refetchInterval: (params.range ?? "24h") === "24h" ? LIVE_REFETCH_MS : false,
    placeholderData: keepPreviousData,
  });
}

export function usePcsFaults(deviceId, pcsId, limit = 200) {
  return useQuery({
    queryKey: queryKeys.pcs.faults(deviceId, pcsId, limit),
    queryFn: () => fetchPcsFaults(deviceId, { pcs_id: pcsId ?? undefined, limit }),
    enabled: Boolean(deviceId),
    refetchInterval: LIVE_REFETCH_MS,
  });
}

// Read-only history. Slower than the live data: responses only appear when
// someone operates the PCS (from its local panel, this round), which is rare.
export function usePcsCommands(deviceId, pcsId, limit = 100) {
  return useQuery({
    queryKey: queryKeys.pcs.commands(deviceId, pcsId, limit),
    queryFn: () => fetchPcsCommands(deviceId, { pcs_id: pcsId ?? undefined, limit }),
    enabled: Boolean(deviceId),
    refetchInterval: 30000,
  });
}

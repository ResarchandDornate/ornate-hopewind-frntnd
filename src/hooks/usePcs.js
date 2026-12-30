"use client";

import { useMemo } from "react";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";

import { fetchDevice, fetchPcs, fetchPcsCommands, fetchPcsFaults, fetchPcsFleet } from "@/lib/devicesApi";
import { queryKeys } from "@/lib/queryKeys";

// Same live interval as useDevices.js: the WebSocket normally invalidates
// first, and polling is the fallback a dropped socket degrades to. Short enough
// that the fallback is not obvious, long enough not to trip the API throttle.
const LIVE_REFETCH_MS = 15000;

// Histories (faults, command responses) and the fleet's helper lookups. A
// fault or a command response is rare, and the socket's ["pcs"] invalidation
// still refetches the faults the moment a batch lands, so polling them every
// 15 s only added load on the memory-starved Mac mini.
const HISTORY_REFETCH_MS = 60000;

/** The one-row units request - shared by usePcsUnits and the fleet's pcs_error lookup, so they share a cache entry. */
const UNITS_PARAMS = { range: "24h", page_size: 1 };

// Module-level so its identity is stable: react-query then structurally
// shares the array, and the Map below rebuilds only when some data changed.
const dataOf = (results) => results.map((result) => result.data);

function useByIdMap(deviceIds, data) {
  return useMemo(() => {
    const map = new Map();
    (deviceIds || []).forEach((id, index) => {
      if (data[index]) map.set(String(id), data[index]);
    });
    return map;
  }, [deviceIds, data]);
}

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
  return useQuery({
    queryKey: queryKeys.pcs.detail(deviceId, UNITS_PARAMS),
    queryFn: () => fetchPcs(deviceId, UNITS_PARAMS),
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
    refetchInterval: HISTORY_REFETCH_MS,
  });
}

// Read-only history. Slower than the live data: responses only appear when
// someone operates the PCS (from its local panel, this round), which is rare.
export function usePcsCommands(deviceId, pcsId, limit = 100) {
  return useQuery({
    queryKey: queryKeys.pcs.commands(deviceId, pcsId, limit),
    queryFn: () => fetchPcsCommands(deviceId, { pcs_id: pcsId ?? undefined, limit }),
    enabled: Boolean(deviceId),
    refetchInterval: HISTORY_REFETCH_MS,
  });
}

/**
 * Device records of the fleet's loggers, keyed by id. The fleet row has no
 * MQTT link fields, and the Last Will rule (lastWillOffline) needs
 * link_state / link_state_since / last_heard_at. Same query key as the detail
 * page's device query, so the two share a cache entry. PCS loggers are few;
 * one small GET each, every 60 s.
 */
export function usePcsFleetDevices(deviceIds) {
  const data = useQueries({
    queries: (deviceIds || []).map((id) => ({
      queryKey: queryKeys.devices.detail(id),
      queryFn: () => fetchDevice(id),
      refetchInterval: HISTORY_REFETCH_MS,
      refetchOnWindowFocus: false,
    })),
    combine: dataOf,
  });
  return useByIdMap(deviceIds, data);
}

/**
 * Unit details (with the retained status message) for the loggers whose
 * pcs_error the fleet table needs - the fleet row does not carry it. The
 * caller passes only loggers that are not live or whose PCS link is down, so
 * a healthy fleet makes no extra requests. Same key as usePcsUnits.
 */
export function usePcsFleetUnitDetails(deviceIds) {
  const data = useQueries({
    queries: (deviceIds || []).map((id) => ({
      queryKey: queryKeys.pcs.detail(id, UNITS_PARAMS),
      queryFn: () => fetchPcs(id, UNITS_PARAMS),
      refetchInterval: HISTORY_REFETCH_MS,
      refetchOnWindowFocus: false,
    })),
    combine: dataOf,
  });
  return useByIdMap(deviceIds, data);
}

"use client";

import { useQuery } from "@tanstack/react-query";

import { getToken } from "@/lib/auth";
import { getHealth } from "@/lib/devicesApi";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Network poll of GET /devices/health/. Kept well above the backend's 2 s
 * per-user cache (DEVICE_HEALTH_CACHE_SECONDS) and the pop-up clock: every
 * open tab sends this request.
 */
export const HEALTH_POLL_MS = 12000;
/** Pop-up re-show clock (HealthNotifier): re-pops from the latest result, sends nothing. */
export const HEALTH_REPOP_MS = 3000;
/**
 * After a failed poll (no response / 5xx), re-check this soon instead of
 * waiting a full HEALTH_POLL_MS, so a real outage is confirmed in seconds while
 * a one-off blip costs one extra request. Only while failing; a good answer
 * goes back to HEALTH_POLL_MS.
 */
export const HEALTH_RETRY_MS = 3000;
/** Consecutive failed polls before "Server connection lost" (one blip is not an outage). */
export const HEALTH_FAIL_STREAK = 3;
/** Endpoint missing (older backend), forbidden or throttled: check rarely and stay silent. */
export const HEALTH_SLOW_POLL_MS = 60000;

/**
 * The query function never throws: every poll settles as a value
 *   { ok: true, data, at }  or  { ok: false, status, isConnectionError, message, at }
 * status 0 = no response (network / timeout), -1 = 2xx with an unusable body.
 *
 * react-query v5 keeps refetchInterval running while a query is in error, but
 * an error result keeps the previous `data` and splits "what happened last"
 * across data/error/isError. As a value each poll is one record with its own
 * timestamp, which is what the failure-streak count in HealthNotifier needs.
 */
async function fetchHealth() {
  try {
    const data = await getHealth();
    if (!data || typeof data !== "object" || !Array.isArray(data.devices) || !data.pipeline) {
      return { ok: false, status: -1, isConnectionError: false, message: "Unexpected health response", at: Date.now() };
    }
    return { ok: true, data, at: Date.now() };
  } catch (error) {
    const isConnectionError = Boolean(error?.isConnectionError);
    return {
      ok: false,
      // No HTTP status and not a connection failure (api.js flags every
      // request that got no answer) = a body api.js rejected: -1, not "down".
      status: typeof error?.status === "number" ? error.status : isConnectionError ? 0 : -1,
      isConnectionError,
      message: error?.message || "Health check failed",
      at: Date.now(),
    };
  }
}

/**
 * True when the SERVER is the problem: no response at all (network / timeout,
 * flagged by api.js) or a 5xx (Django down behind the proxy, Cloudflare
 * 502/521/522/524). Not 401: api.js already refreshes the token or sends the
 * user to /login. 403/404/429 are not "down" either - the server answered.
 */
export function isBackendDown(result) {
  if (!result || result.ok) return false;
  return result.isConnectionError || result.status >= 500;
}

const isQuietFailure = (result) =>
  Boolean(result && !result.ok && [403, 404, 429].includes(result.status));

/**
 * Connection health for the pop-up notifier. Mount ONCE per tab (HealthNotifier
 * does); any other reader passes { passive: true }.
 *
 * react-query never starts an interval refetch while the previous one is still
 * in flight, retry is off (HEALTH_RETRY_MS is the retry), and nothing is sent
 * without a token. Background tabs stop polling (react-query default), which
 * keeps several open tabs from multiplying the load; the tab catches up on
 * focus.
 */
export default function useSystemHealth({ enabled = true, passive = false } = {}) {
  const query = useQuery({
    queryKey: queryKeys.health,
    queryFn: fetchHealth,
    enabled: enabled && Boolean(getToken()),
    // passive (Settings page): read HealthNotifier's cached result without a
    // timer of its own - refetchInterval is per observer, so a second polling
    // observer would double the requests. Fetches only if nothing is cached.
    refetchOnMount: !passive,
    refetchOnWindowFocus: !passive,
    refetchInterval: (q) => {
      if (passive || !getToken()) return false;
      const result = q.state.data;
      if (isQuietFailure(result)) return HEALTH_SLOW_POLL_MS;
      if (isBackendDown(result)) return HEALTH_RETRY_MS;
      return HEALTH_POLL_MS;
    },
    retry: false,
    staleTime: 0,
  });

  // The latest poll result (or undefined before the first one settles).
  return query.data;
}

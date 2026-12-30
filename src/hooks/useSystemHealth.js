"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getToken } from "@/lib/auth";
import { getHealth } from "@/lib/devicesApi";
import { queryKeys } from "@/lib/queryKeys";

export const HEALTH_POLL_MS = 3000;

// When the endpoint itself is missing (older backend) or throttled, polling it
// every 3 s only adds load and noise - drop to a slow check until it answers.
const SLOW_POLL_MS = 60000;

/**
 * True when the failure means the SERVER is the problem: no response at all
 * (network / timeout - flagged by api.js) or a 5xx (Django down behind the
 * proxy, Cloudflare 502/521/522/524). A 401 is NOT included: api.js already
 * refreshes the token or sends the user to /login. 403/404/429 are not "down"
 * either - the server answered.
 */
export function isBackendDownError(error) {
  if (!error) return false;
  if (error.isConnectionError) return true;
  return typeof error.status === "number" && error.status >= 500;
}

/**
 * Connection health for the pop-up notifier.
 *
 * One request per 3 s per tab: react-query never starts an interval refetch
 * while the previous one is still in flight, retry is off (the next tick IS
 * the retry), and nothing is sent without a token. Background tabs stop
 * polling (react-query default), which is what keeps several open tabs from
 * multiplying the load; the tab catches up on focus.
 */
export default function useSystemHealth({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: queryKeys.health,
    queryFn: getHealth,
    enabled: enabled && Boolean(getToken()),
    refetchInterval: (q) => {
      if (!getToken()) return false;
      const status = q.state.error?.status;
      if (status === 404 || status === 429) return SLOW_POLL_MS;
      return HEALTH_POLL_MS;
    },
    retry: false,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });

  return {
    data: query.data,
    error: query.error,
    isBackendDown: isBackendDownError(query.error),
    dataUpdatedAt: query.dataUpdatedAt,
    errorUpdatedAt: query.errorUpdatedAt,
    // True while the newest settled result is the error (keepPreviousData
    // keeps the last good `data` around alongside it).
    isError: query.isError,
  };
}

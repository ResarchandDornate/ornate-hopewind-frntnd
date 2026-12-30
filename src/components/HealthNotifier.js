"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNowStrict, isToday } from "date-fns";
import { toast } from "sonner";

import { useShell } from "@/components/ShellContext";
import useSystemHealth, {
  HEALTH_FAIL_STREAK,
  HEALTH_REPOP_MS,
  isBackendDown,
} from "@/hooks/useSystemHealth";
import { HEALTH_SNOOZE_KEY } from "@/lib/auth";
import { getConnectionState, subscribeConnection } from "@/lib/connectivity";
import { HEALTH_TOASTER_ID } from "@/lib/toast";

/**
 * Connection-health pop-ups: "which device has a problem, and is it the device
 * or us?".
 *
 * GET /devices/health/ is polled every 12 s (useSystemHealth). Independently,
 * every HEALTH_REPOP_MS (3 s) the current issues are re-shown from the latest
 * result as sonner toasts with STABLE ids, so a tick updates a toast in place
 * rather than stacking a copy, and a toast the user closed comes back on the
 * next tick - that re-pop is the requested behaviour. "Snooze 15 min" is the
 * way to silence one (sessionStorage, so it ends with the tab).
 *
 * Division of labour with ConnectionGuard (mounted in Providers):
 *   - No response at all (network down, server unreachable, timeout): the
 *     Guard's full-screen popup owns that, including "No internet
 *     connection". While it is up this component shows nothing and freezes its
 *     state, so there is no second "server lost" toast and no false "back
 *     online" toasts when the Guard clears (the Guard prints its own).
 *   - Server answers but is broken (5xx - e.g. Cloudflare 502 while Django is
 *     down) for HEALTH_FAIL_STREAK polls in a row (one failed poll is not an
 *     outage), or the live WebSocket - after it had connected this session -
 *     has been down > 40 s while HTTP works: the Guard does not see these, so
 *     the `health-backend` toast covers them.
 *   - pipeline: one toast per pipeline issue (MQTT worker / broker / HiveMQ
 *     bridge / server internet / ingest queue). Devices tagged pipeline_down
 *     are listed inside it instead of getting their own toasts.
 *   - devices: one toast per device; above 4, the 3 most important + "+N more".
 * Endpoint missing (404), forbidden or throttled: silent, polled every 60 s.
 *
 * Uses the dedicated bottom-right <Toaster id={HEALTH_TOASTER_ID}>
 * (Providers.js), so these persistent toasts never cover the Topbar; richColors
 * + the theme prop give colours that are correct in light and dark.
 */

// Cleared by clearSession (lib/auth.js) so snoozes do not carry over to the
// next user signing in on the same tab.
const SNOOZE_KEY = HEALTH_SNOOZE_KEY;
const SNOOZE_MS = 15 * 60 * 1000;
// Socket down this long (after having been open) before it counts as "server lost".
const WS_GRACE_MS = 40 * 1000;
// useDeviceSocket's reconnect backoff is capped at 30 s and only resets on a
// successful open, so after an outage HTTP can be back up to 30 s before the
// socket is. Right after such a recovery the socket rule waits this long.
const WS_MAX_BACKOFF_MS = 30 * 1000;
const WS_RECOVERY_GRACE_MS = WS_GRACE_MS + WS_MAX_BACKOFF_MS;
// Individual toasts while there are at most 4 device issues; above that,
// 3 toasts + one "+N more" summary.
const DEVICE_SUMMARY_THRESHOLD = 4;
const MAX_DEVICE_TOASTS = 3;
const RECOVERY_MS = 6000;

const BACKEND_ID = "health-backend";
const SUMMARY_ID = "health-dev-more";
const deviceToastId = (id) => `health-dev-${id}`;
const pipeToastId = (code) => `health-pipe-${code}`;

// Pipeline codes that are stages of one problem. A code turning into another
// of its family (queue_backlog -> queue_stalled, bridge_down ->
// cloud_unreachable) is not a recovery and must not be announced as resolved.
const PIPE_FAMILY = {
  queue_backlog: "queue",
  queue_stalled: "queue",
  mqtt_worker_down: "ingest",
  broker_disconnected: "ingest",
  bridge_down: "ingest",
  cloud_unreachable: "ingest",
};
const pipeFamily = (code) =>
  PIPE_FAMILY[code] ?? (String(code).startsWith("queue_") ? "queue" : code);

// Lower = more important: decides which 3 devices get their own toast, and
// keeps that choice stable from tick to tick so the toasts do not shuffle.
const CODE_RANK = {
  pipeline_down: 0,
  logger_offline: 1,
  no_contact: 2,
  never_connected: 3,
  pcs_unreachable: 4,
  units_not_answering: 5,
};

// error = server / MQTT side, warning = the logger itself is not reaching us,
// info = logger reaches us but what is behind it (inverters / PCS) does not.
const CODE_TONE = {
  pipeline_down: "error",
  logger_offline: "warning",
  no_contact: "warning",
  never_connected: "warning",
  pcs_unreachable: "info",
  units_not_answering: "info",
};

// Pipeline codes that stop data (backend compute_pipeline's "down" set) are
// red; the rest (redis_unreachable, queue_backlog: data delayed / health
// unknown) are amber.
const PIPELINE_DOWN_CODES = new Set([
  "mqtt_worker_down",
  "broker_disconnected",
  "bridge_down",
  "cloud_unreachable",
  "queue_stalled",
]);

const RECOVERY_TEXT = {
  units_not_answering: "inverters answering again",
  pcs_unreachable: "PCS reachable again",
};

// ---- snooze store (sessionStorage) ----

function readSnoozes() {
  if (typeof window === "undefined") return {};
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(SNOOZE_KEY) || "{}");
    const now = Date.now();
    const live = {};
    let pruned = false;
    for (const [id, until] of Object.entries(raw || {})) {
      if (Number(until) > now) live[id] = Number(until);
      else pruned = true;
    }
    if (pruned) window.sessionStorage.setItem(SNOOZE_KEY, JSON.stringify(live));
    return live;
  } catch {
    return {};
  }
}

function snooze(id) {
  if (typeof window === "undefined") return;
  try {
    const all = readSnoozes();
    all[id] = Date.now() + SNOOZE_MS;
    window.sessionStorage.setItem(SNOOZE_KEY, JSON.stringify(all));
  } catch {
    // Storage full / blocked: the toast still closes, it just re-pops.
  }
}

// ---- formatting ----

function sinceText(value) {
  if (value == null || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const clock = format(date, isToday(date) ? "HH:mm" : "d MMM HH:mm");
  return `since ${clock} (${formatDistanceToNowStrict(date)} ago)`;
}

const deviceLabel = (d) => d?.name || d?.serial_number || `Device ${d?.id}`;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function listNames(devices, max = 3) {
  const names = devices.slice(0, max).map(deviceLabel);
  const rest = devices.length - names.length;
  return rest > 0 ? `${names.join(", ")} +${rest} more` : names.join(", ");
}

function Description({ lines }) {
  const shown = lines.filter(Boolean);
  if (!shown.length) return null;
  return (
    <span className="flex flex-col gap-0.5">
      {shown.map((line, i) => (
        <span key={i}>{line}</span>
      ))}
    </span>
  );
}

// The health endpoint tags each device with kind: "pcs" | "inverter"
// (devices/health.py classify_device), so a PCS logger that is offline or
// silent still links to its PCS page.
const isPcsDevice = (d) => d?.kind === "pcs" || d?.code === "pcs_unreachable";

const deviceHref = (d) => (isPcsDevice(d) ? `/pcs/${d.id}` : `/devices/${d.id}`);

const isIssue = (d) => Boolean(d) && (d.status === "issue" || (Boolean(d.code) && d.code !== "ok"));

const compareIds = (a, b) => {
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : String(a).localeCompare(String(b));
};

export default function HealthNotifier() {
  const router = useRouter();
  const { connected } = useShell();
  const cached = useSystemHealth();
  // The health query outlives this component: after a logout + login in the
  // same tab, react-query would hand back the previous user's cached result
  // (their loggers, their /pcs/<id> links) until the first new poll lands.
  // Only act on polls that settled after this mount.
  const [mountedAt] = useState(() => Date.now());
  const result = cached && cached.at >= mountedAt ? cached : undefined;

  const latest = useRef({ result, connected });
  const routerRef = useRef(router);
  // Only a socket that has connected in this session can be "lost": before
  // its first open it is just starting up (or the page never had one).
  const wsEverOpen = useRef(false);
  const wsDownSince = useRef(null);
  // Grace the socket rule applies: WS_GRACE_MS normally, WS_RECOVERY_GRACE_MS
  // right after the server was shown reachable again (Guard cleared / 5xx
  // ended), while the socket is still sitting out its reconnect backoff.
  const wsGraceMs = useRef(WS_GRACE_MS);
  // Set while ConnectionGuard's popup is up or HTTP is failing: on the next
  // healthy sync the socket grace window restarts from that moment.
  const wsRestartPending = useRef(false);
  const backendSince = useRef(null);
  // True only while the "server lost" toast is actually on screen (not
  // snoozed), so a snoozed outage never ends in a "restored" toast.
  const backendShown = useRef(false);
  // Consecutive failed polls, counted once per poll result (result.at).
  const failStreak = useRef({ at: 0, n: 0, since: null });
  // Every toast id this component currently has on screen.
  const displayed = useRef(new Set());
  // Active issues from the last good response: id -> { kind, label, code }.
  const activeIssues = useRef(new Map());

  useEffect(() => {
    routerRef.current = router;
    latest.current = { result, connected };
  });

  useEffect(() => {
    if (connected) {
      wsEverOpen.current = true;
      wsDownSince.current = null;
      wsGraceMs.current = WS_GRACE_MS;
    } else if (wsEverOpen.current && wsDownSince.current == null) {
      wsDownSince.current = Date.now();
    }
  }, [connected]);

  const show = useCallback((tone, id, title, { lines = [], href } = {}) => {
    const fn = toast[tone] || toast;
    fn(title, {
      id,
      toasterId: HEALTH_TOASTER_ID,
      description: <Description lines={lines} />,
      duration: Infinity,
      action: href
        ? {
            label: "View",
            onClick: (event) => {
              // Keep it open: the problem is still there, and closing it here
              // would only make it pop back 3 s later on the new page.
              event?.preventDefault?.();
              routerRef.current.push(href);
            },
          }
        : undefined,
      cancel: {
        label: "Snooze 15 min",
        onClick: () => {
          snooze(id);
          displayed.current.delete(id);
        },
      },
    });
    displayed.current.add(id);
  }, []);

  const hide = useCallback((id) => {
    if (displayed.current.has(id)) {
      toast.dismiss(id);
      displayed.current.delete(id);
    }
  }, []);

  const sync = useCallback(() => {
    const { result: r, connected: connectedNow } = latest.current;
    const now = Date.now();

    // Count each poll result once, however many times this runs.
    if (r && r.at !== failStreak.current.at) {
      const f = failStreak.current;
      failStreak.current = isBackendDown(r)
        ? { at: r.at, n: f.n + 1, since: f.since ?? r.at }
        : { at: r.at, n: 0, since: null };
    }

    // ConnectionGuard's popup is up: it is the one message. Read the module
    // state directly (not React state) so a poll that just failed is seen
    // with the Guard's verdict from the same tick. Freeze everything else so
    // its recovery does not trigger a burst of "back online" toasts.
    if (!getConnectionState().online) {
      hide(BACKEND_ID);
      backendShown.current = false;
      backendSince.current = null;
      // Polls that failed during the Guard's outage are its outage, not a
      // 5xx streak: without this, the first sync after the Guard clears would
      // flash "Server connection lost" until the next poll lands.
      failStreak.current = { ...failStreak.current, n: 0, since: null };
      // The socket outage is part of the same outage the Guard is showing:
      // do not let it accumulate time toward a "server lost" toast.
      wsDownSince.current = null;
      wsRestartPending.current = true;
      return;
    }

    const snoozes = readSnoozes();

    // ---- server side: N failed polls in a row, or socket down > 40 s ----
    const httpDown = failStreak.current.n >= HEALTH_FAIL_STREAK;
    if (httpDown) {
      wsRestartPending.current = true;
    } else if (wsRestartPending.current && r) {
      // Server just shown reachable again: restart the socket's grace window
      // from now, long enough to cover its reconnect backoff.
      wsRestartPending.current = false;
      wsDownSince.current = connectedNow || !wsEverOpen.current ? null : now;
      wsGraceMs.current = connectedNow ? WS_GRACE_MS : WS_RECOVERY_GRACE_MS;
    }
    const wsDown =
      !httpDown && wsDownSince.current != null && now - wsDownSince.current > wsGraceMs.current;

    if (httpDown || wsDown) {
      if (backendSince.current == null) {
        backendSince.current = httpDown ? (failStreak.current.since ?? now) : wsDownSince.current;
      }
      if (snoozes[BACKEND_ID]) {
        // Snoozed: no toast now, and so no "restored" toast later for an
        // outage the user chose to silence.
        hide(BACKEND_ID);
        backendShown.current = false;
      } else {
        const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
        const status = r && !r.ok && r.status > 0 ? r.status : null;
        const since = sinceText(backendSince.current);
        let title;
        let detail;
        if (browserOffline) {
          title = "This computer is offline";
          detail = "No network on this computer. Device status on screen may be out of date.";
        } else if (httpDown) {
          title = "Server connection lost";
          detail = status
            ? `The server answered with an error (HTTP ${status}). Device status on screen may be out of date.`
            : "The Hopewind server is not answering. Device status on screen may be out of date.";
        } else {
          title = "Live connection to server lost";
          detail = "Live updates stopped; pages fall back to periodic refresh.";
        }
        show("error", BACKEND_ID, title, { lines: [detail, since] });
        backendShown.current = true;
      }
    } else {
      if (backendShown.current) {
        hide(BACKEND_ID);
        toast.success("Server connection restored", {
          id: `${BACKEND_ID}-ok`,
          toasterId: HEALTH_TOASTER_ID,
          duration: RECOVERY_MS,
        });
      }
      backendShown.current = false;
      backendSince.current = null;
    }

    // Device / pipeline toasts only from a good answer. After a failed poll
    // the data is stale: leave those toasts as they are rather than
    // re-asserting or "recovering" anything. 404 etc. never shows anything.
    if (!r || !r.ok) return;

    const data = r.data;
    const pipeline = data.pipeline || {};
    const issues = Array.isArray(pipeline.issues) ? pipeline.issues : [];
    const devices = Array.isArray(data.devices) ? data.devices : [];
    const byId = new Map(devices.map((d) => [String(d.id), d]));

    const nextIssues = new Map();
    const desired = new Set();

    // ---- pipeline (MQTT worker / broker / HiveMQ bridge / internet / queue) ----
    // Devices the backend tagged pipeline_down are folded into these toasts:
    // N copies of "Server not receiving data" would bury everything else, and
    // the point is that it is NOT those devices' WiFi.
    const pipelineVictims = devices.filter((d) => isIssue(d) && d.code === "pipeline_down");
    const foldPipelineDevices = issues.length > 0;

    for (const issue of issues) {
      if (!issue?.code) continue;
      const id = pipeToastId(issue.code);
      const title = issue.title || "Data pipeline issue";
      nextIssues.set(id, { kind: "pipe", label: title, code: issue.code });
      if (snoozes[id]) continue;
      desired.add(id);
      show(PIPELINE_DOWN_CODES.has(issue.code) ? "error" : "warning", id, title, {
        lines: [
          issue.detail,
          pipelineVictims.length
            ? `Affects ${plural(pipelineVictims.length, "device")}: ${listNames(pipelineVictims)}`
            : null,
          sinceText(issue.since),
        ],
      });
    }

    // ---- devices ----
    const deviceIssues = devices
      .filter((d) => isIssue(d) && !(foldPipelineDevices && d.code === "pipeline_down"))
      .sort((a, b) => (CODE_RANK[a.code] ?? 9) - (CODE_RANK[b.code] ?? 9) || compareIds(a.id, b.id));

    for (const d of deviceIssues) {
      nextIssues.set(deviceToastId(d.id), { kind: "device", label: deviceLabel(d), code: d.code });
    }

    const unsnoozed = deviceIssues.filter((d) => !snoozes[deviceToastId(d.id)]);
    const ownToasts =
      unsnoozed.length > DEVICE_SUMMARY_THRESHOLD ? unsnoozed.slice(0, MAX_DEVICE_TOASTS) : unsnoozed;
    const overflow = unsnoozed.slice(ownToasts.length);

    for (const d of ownToasts) {
      const id = deviceToastId(d.id);
      desired.add(id);
      show(CODE_TONE[d.code] || "warning", id, `${deviceLabel(d)}: ${d.title || "Connection issue"}`, {
        lines: [d.detail, sinceText(d.since || d.last_contact_at)],
        href: deviceHref(d),
      });
      // A stale "back online" for this device must not sit beside its new issue.
      toast.dismiss(`${id}-ok`);
    }

    if (overflow.length && !snoozes[SUMMARY_ID]) {
      desired.add(SUMMARY_ID);
      show("warning", SUMMARY_ID, `+${plural(overflow.length, "more device")} with issues`, {
        lines: [listNames(overflow, 4)],
        href: "/devices",
      });
    }

    // ---- close what is no longer wanted; announce real recoveries once ----
    for (const id of Array.from(displayed.current)) {
      if (id === BACKEND_ID || desired.has(id)) continue;
      hide(id);
    }

    const pipeFamiliesNow = new Set();
    for (const issue of nextIssues.values()) {
      if (issue.kind === "pipe") pipeFamiliesNow.add(pipeFamily(issue.code));
    }

    for (const [id, prev] of activeIssues.current) {
      if (nextIssues.has(id)) continue;
      // Snoozed: the user chose not to hear about this one, its recovery included.
      if (snoozes[id]) continue;
      if (prev.kind === "device") {
        const d = byId.get(id.slice("health-dev-".length));
        // Only a device that is present and OK has recovered. One that moved
        // to pipeline_down (folded) or vanished from the list has not.
        if (!d || isIssue(d)) continue;
        const text = RECOVERY_TEXT[prev.code] || "back online";
        toast.success(`${prev.label} ${text}`, { id: `${id}-ok`, toasterId: HEALTH_TOASTER_ID, duration: RECOVERY_MS });
      } else {
        // A code that turned into another stage of the same problem has not
        // been resolved.
        if (pipeFamiliesNow.has(pipeFamily(prev.code))) continue;
        toast.success(`${prev.label}: resolved`, { id: `${id}-ok`, toasterId: HEALTH_TOASTER_ID, duration: RECOVERY_MS });
      }
    }
    activeIssues.current = nextIssues;
  }, [hide, show]);

  // Sync on every new poll result / socket change / Guard transition, and on
  // an independent 3 s clock (re-pop closed toasts, socket rule) that keeps
  // running even if a poll hangs. The clock sends nothing: it re-reads the
  // latest result.
  useEffect(() => {
    sync();
  }, [sync, result, connected]);

  useEffect(() => subscribeConnection(() => sync()), [sync]);

  useEffect(() => {
    const timer = setInterval(sync, HEALTH_REPOP_MS);
    return () => clearInterval(timer);
  }, [sync]);

  // Leaving the dashboard (logout) takes every health toast with it.
  useEffect(() => {
    const shown = displayed.current;
    return () => {
      for (const id of shown) toast.dismiss(id);
      shown.clear();
    };
  }, []);

  return null;
}

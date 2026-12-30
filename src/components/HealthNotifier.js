"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNowStrict, isToday } from "date-fns";
import { toast } from "sonner";

import { useShell } from "@/components/ShellContext";
import useSystemHealth, { HEALTH_POLL_MS } from "@/hooks/useSystemHealth";
import { subscribeConnection } from "@/lib/connectivity";

/**
 * Connection-health pop-ups: "which device has a problem, and is it the device
 * or us?".
 *
 * Every 3 s (each poll of GET /devices/health/) the current issues are re-shown
 * as sonner toasts with STABLE ids, so a tick updates the toast in place rather
 * than stacking a copy, and a toast the user closed comes back on the next tick
 * - that re-pop is the requested behaviour. "Snooze 15 min" is the way to
 * silence one (sessionStorage, so it ends with the tab like the session does).
 *
 * Division of labour with ConnectionGuard (mounted in Providers):
 *   - No response at all (network down, server unreachable, timeout): the
 *     Guard's full-screen popup owns that. While it is up this component shows
 *     nothing and freezes its state, so there is no second "server lost" toast
 *     and no false "back online" toasts when the Guard clears (the Guard prints
 *     its own "Back online").
 *   - Server answers but is broken (5xx - e.g. Cloudflare 502 while Django is
 *     down), or the live WebSocket has been down > 10 s while HTTP works: the
 *     Guard does not see these, so the `health-backend` toast covers them.
 *
 * Uses the app's single <Toaster> (Providers.js): richColors + the theme prop
 * give error/warning/info/success colours that are correct in light and dark.
 */

const SNOOZE_KEY = "kb-health-snooze";
const SNOOZE_MS = 15 * 60 * 1000;
const WS_GRACE_MS = 10 * 1000;
// useDeviceSocket's reconnect backoff is capped at 30 s and only resets on a
// successful open, so after an outage HTTP can be back up to 30 s before the
// socket is. Right after such a recovery the socket rule waits this long.
const WS_MAX_BACKOFF_MS = 30 * 1000;
const WS_RECOVERY_GRACE_MS = WS_GRACE_MS + WS_MAX_BACKOFF_MS;
// Spec: individual toasts while there are at most 4 device issues; above that,
// 3 toasts + one "+N more" summary.
const DEVICE_SUMMARY_THRESHOLD = 4;
const MAX_DEVICE_TOASTS = 3;
const RECOVERY_MS = 6000;

const BACKEND_ID = "health-backend";
const SUMMARY_ID = "health-dev-more";
const deviceToastId = (id) => `health-dev-${id}`;
const pipeToastId = (code) => `health-pipe-${code}`;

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

const PIPELINE_DOWN_CODES = new Set([
  "mqtt_worker_down",
  "broker_disconnected",
  "bridge_down",
  "cloud_unreachable",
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

function sinceText(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const clock = format(date, isToday(date) ? "HH:mm" : "d MMM HH:mm");
  return `since ${clock} (${formatDistanceToNowStrict(date)} ago)`;
}

const deviceLabel = (d) => d?.name || d?.serial_number || `Device ${d?.id}`;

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

const isIssue = (d) => d && (d.status === "issue" || (d.code && d.code !== "ok"));

export default function HealthNotifier() {
  const router = useRouter();
  const { connected } = useShell();
  const health = useSystemHealth();

  // Reflects ConnectionGuard: false while its full-screen popup is showing.
  const [netOnline, setNetOnline] = useState(true);
  useEffect(() => subscribeConnection((s) => setNetOnline(s.online)), []);

  const latest = useRef({});
  const wsDownSince = useRef(null);
  // Grace the socket rule applies: WS_GRACE_MS normally, WS_RECOVERY_GRACE_MS
  // right after the server was shown reachable again (Guard cleared / 5xx
  // ended), while the socket is still sitting out its reconnect backoff.
  const wsGraceMs = useRef(WS_GRACE_MS);
  // Set while ConnectionGuard's popup is up or HTTP is failing: on the next
  // healthy sync the socket grace window restarts from that moment.
  const wsRestartPending = useRef(false);
  const backendSince = useRef(null);
  const backendShown = useRef(false);
  // Every toast id this component currently has on screen.
  const displayed = useRef(new Set());
  // Active issues from the last good response: id -> { kind, label, code }.
  const activeIssues = useRef(new Map());
  const routerRef = useRef(router);

  useEffect(() => {
    routerRef.current = router;
    latest.current = { health, netOnline, connected };
  });

  useEffect(() => {
    if (connected) {
      wsDownSince.current = null;
      wsGraceMs.current = WS_GRACE_MS;
    } else if (wsDownSince.current == null) {
      wsDownSince.current = Date.now();
    }
  }, [connected]);

  const show = useCallback((tone, id, title, { lines = [], href, snoozable = true } = {}) => {
    const fn = toast[tone] || toast;
    fn(title, {
      id,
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
      cancel: snoozable
        ? {
            label: "Snooze 15 min",
            onClick: () => {
              snooze(id);
              displayed.current.delete(id);
            },
          }
        : undefined,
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
    const { health: h, netOnline: online } = latest.current;
    if (!h) return;

    // ConnectionGuard's popup is up: it is the one message. Freeze everything
    // else so its recovery does not trigger a burst of "back online" toasts.
    if (!online) {
      hide(BACKEND_ID);
      backendShown.current = false;
      backendSince.current = null;
      // The socket outage is part of the same outage the Guard is showing:
      // do not let it accumulate time toward a "server lost" toast.
      wsDownSince.current = null;
      wsRestartPending.current = true;
      return;
    }

    const snoozes = readSnoozes();
    const now = Date.now();
    const connectedNow = latest.current.connected;

    // ---- server side: 5xx from the health endpoint, or socket down > 10 s ----
    // Connection-level failures are excluded explicitly: they belong to the
    // Guard, even in the instant before its state update reaches us.
    const httpDown = h.isError && h.isBackendDown && !h.error?.isConnectionError;
    if (httpDown) {
      wsRestartPending.current = true;
    } else if (wsRestartPending.current) {
      // Server just shown reachable again: restart the socket's grace window
      // from now, long enough to cover its reconnect backoff.
      wsRestartPending.current = false;
      wsDownSince.current = connectedNow ? null : now;
      wsGraceMs.current = connectedNow ? WS_GRACE_MS : WS_RECOVERY_GRACE_MS;
    }
    const wsDown =
      !httpDown && wsDownSince.current != null && now - wsDownSince.current > wsGraceMs.current;
    if (httpDown || wsDown) {
      if (backendSince.current == null) {
        backendSince.current = httpDown ? now : wsDownSince.current;
      }
      if (!snoozes[BACKEND_ID]) {
        const since = sinceText(new Date(backendSince.current).toISOString());
        show(
          "error",
          BACKEND_ID,
          httpDown ? "Server connection lost" : "Live connection to server lost",
          {
            lines: httpDown
              ? [
                  `The server answered with an error${h.error?.status ? ` (HTTP ${h.error.status})` : ""}. Device status on screen may be out of date.`,
                  since,
                ]
              : ["Live updates stopped; pages fall back to periodic refresh.", since],
          }
        );
      } else {
        hide(BACKEND_ID);
      }
      backendShown.current = true;
    } else {
      if (backendShown.current) {
        hide(BACKEND_ID);
        toast.success("Server connection restored", { id: `${BACKEND_ID}-ok`, duration: RECOVERY_MS });
      }
      backendShown.current = false;
      backendSince.current = null;
    }

    // Device / pipeline toasts only from a FRESH good answer. After a failed
    // poll the previous data is stale: leave those toasts as they are rather
    // than re-asserting or "recovering" anything from it.
    const data = h.data;
    if (h.isError || !data || typeof data !== "object") return;

    const pipeline = data.pipeline || {};
    const issues = Array.isArray(pipeline.issues) ? pipeline.issues : [];
    const devices = Array.isArray(data.devices) ? data.devices : [];
    const byId = new Map(devices.map((d) => [d.id, d]));

    const nextIssues = new Map();
    const desired = new Set();

    // ---- pipeline (MQTT worker / broker / HiveMQ bridge / internet) ----
    // Devices the backend tagged pipeline_down are folded into these toasts:
    // N copies of "Server not receiving data" would bury everything else, and
    // the point is that it is NOT those devices' WiFi.
    const pipelineVictims = devices.filter((d) => isIssue(d) && d.code === "pipeline_down");
    const foldPipelineDevices = issues.length > 0;
    // Codes that mean "no device data is reaching the server" (backend
    // compute_pipeline's "down" set) are red; the rest (redis_unreachable,
    // queue_backlog: data delayed / health unknown) are amber.
    const pipeTone = (code) => (PIPELINE_DOWN_CODES.has(code) ? "error" : "warning");

    for (const issue of issues) {
      if (!issue?.code) continue;
      const id = pipeToastId(issue.code);
      nextIssues.set(id, { kind: "pipe", label: issue.title || "Data pipeline issue" });
      if (snoozes[id]) continue;
      desired.add(id);
      show(pipeTone(issue.code), id, issue.title || "Data pipeline issue", {
        lines: [
          issue.detail,
          pipelineVictims.length
            ? `Affects ${pipelineVictims.length} device${pipelineVictims.length === 1 ? "" : "s"}: ${listNames(pipelineVictims)}`
            : null,
          sinceText(issue.since),
        ],
      });
    }

    // ---- devices ----
    const deviceIssues = devices
      .filter((d) => isIssue(d) && !(foldPipelineDevices && d.code === "pipeline_down"))
      .sort(
        (a, b) =>
          (CODE_RANK[a.code] ?? 9) - (CODE_RANK[b.code] ?? 9) || String(a.id).localeCompare(String(b.id))
      );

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
      show(
        "warning",
        SUMMARY_ID,
        `+${overflow.length} more device${overflow.length === 1 ? "" : "s"} with issues`,
        { lines: [listNames(overflow, 4)], href: "/devices" }
      );
    }

    // ---- close what is no longer wanted; announce real recoveries ----
    for (const id of Array.from(displayed.current)) {
      if (id === BACKEND_ID || desired.has(id)) continue;
      hide(id);
    }

    for (const [id, prev] of activeIssues.current) {
      if (nextIssues.has(id)) continue;
      if (prev.kind === "device") {
        const deviceId = id.slice("health-dev-".length);
        const d = byId.get(Number(deviceId)) ?? byId.get(deviceId);
        // Only a device that is present and OK has recovered. One that moved
        // to pipeline_down (folded) or vanished from the list has not.
        if (!d || isIssue(d)) continue;
        const text = RECOVERY_TEXT[prev.code] || "back online";
        toast.success(`${prev.label} ${text}`, { id: `${id}-ok`, duration: RECOVERY_MS });
      } else {
        toast.success(`${prev.label} - resolved`, { id: `${id}-ok`, duration: RECOVERY_MS });
      }
    }
    activeIssues.current = nextIssues;
  }, [hide, show]);

  // Sync on every settled poll / connectivity change, and on a 3 s clock so the
  // socket rule and the re-pop of closed toasts still run if a poll hangs.
  useEffect(() => {
    sync();
  }, [sync, health.dataUpdatedAt, health.errorUpdatedAt, connected, netOnline]);

  useEffect(() => {
    const timer = setInterval(sync, HEALTH_POLL_MS);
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

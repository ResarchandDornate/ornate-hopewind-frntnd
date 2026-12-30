// Central query-key registry. Keeping keys in one place is what makes targeted
// invalidation possible - a page can invalidate `devices.all` without knowing
// which components happen to be subscribed to it.
export const queryKeys = {
  ota: {
    all: ["ota"],
    releases: ["ota", "releases"],
    campaigns: ["ota", "campaigns"],
    campaign: (id) => ["ota", "campaign", String(id)],
    events: (cid, jid) => ["ota", "events", String(cid), String(jid)],
  },
  overview: ["overview"],
  generation: (range, deviceId, inverterId, detail) => [
    "generation",
    range,
    deviceId ?? "all",
    // Part of the key, not just the request: without it, switching inverters
    // would serve the previous unit's cached curve under the new heading.
    inverterId ?? "all",
    detail ?? "default",
  ],
  energySummary: (period, deviceId, inverterId) => [
    "energy-summary",
    period,
    deviceId ?? "all",
    inverterId ?? "all",
  ],
  comparison: (range) => ["comparison", range],
  devices: {
    all: ["devices"],
    list: (params) => ["devices", "list", params ?? {}],
    detail: (id) => ["devices", "detail", String(id)],
    latestTelemetry: ["devices", "latest-telemetry"],
    fleetSummary: ["devices", "fleet-summary"],
    faults: (limit) => ["devices", "faults", limit ?? 300],
    units: (id) => ["devices", "units", String(id)],
    siteSummary: (id) => ["devices", "site-summary", String(id)],
    commands: (id, unitId) => ["devices", "commands", String(id), unitId ?? "all"],
    meter: (id, range) => ["devices", "meter", String(id), range],
  },
  // PCS keys sit under their own root so the socket can invalidate every PCS
  // screen in one call without also refetching the inverter queries.
  pcs: {
    all: ["pcs"],
    fleet: ["pcs", "fleet"],
    detail: (id, params) => ["pcs", "detail", String(id), params ?? {}],
    faults: (id, pcsId, limit) => ["pcs", "faults", String(id), pcsId ?? "all", limit ?? 200],
    commands: (id, pcsId, limit) => ["pcs", "commands", String(id), pcsId ?? "all", limit ?? 100],
  },
  // The PCS trend series sits OUTSIDE the "pcs" root on purpose: the socket
  // invalidates ["pcs"] after every ingest batch, and a 7- or 30-day series is
  // a full range scan on the backend (thinning happens in Python). The series
  // refreshes on its own schedule instead - see usePcsSeries.
  pcsSeries: (id, params) => ["pcs-series", String(id), params ?? {}],
  readings: (params) => ["readings", params ?? {}],
  aggregates: (params) => ["aggregates", params ?? {}],
  analytics: (params) => ["analytics", params ?? {}],
  userSummary: ["aggregates", "user-summary"],
  userTotal: ["aggregates", "user-total"],
  mqttHealth: ["mqtt", "health"],
  // Connection-health pop-ups (HealthNotifier). Own root so no socket-driven
  // invalidation of ["devices"] doubles its 3 s poll.
  health: ["system-health"],
  me: ["me"],
};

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
  readings: (params) => ["readings", params ?? {}],
  aggregates: (params) => ["aggregates", params ?? {}],
  analytics: (params) => ["analytics", params ?? {}],
  userSummary: ["aggregates", "user-summary"],
  userTotal: ["aggregates", "user-total"],
  mqttHealth: ["mqtt", "health"],
  me: ["me"],
};

import { downloadFile, getData, getList, patchData, postData, postForm } from "./api";

// One module holding every backend path the app uses. Pages call these instead
// of writing URLs inline, so an endpoint rename is a one-line change here.

const qs = (params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") search.append(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : "";
};

// ---- Dashboard ----
export const fetchOverview = () => getData("/devices/devices/overview/");

// Charts draw one reading per 15 minutes. The logger reported every minute
// until 4 Dec and every 15 minutes since; the backend's ?interval=15 keeps the
// first reading in each 15-minute slot so both stretches draw alike. Nothing
// is deleted - exports omit `interval` and still get every row.
export const CHART_INTERVAL_MINUTES = 15;

export const fetchGeneration = (range = "24h", deviceId, inverterId = null, detail) =>
  getData(
    `/devices/devices/generation/${qs({
      range,
      device: deviceId,
      ...(inverterId != null ? { inverter_id: inverterId } : {}),
      ...(detail ? { detail } : {}),
      interval: CHART_INTERVAL_MINUTES,
    })}`
  );

export const fetchEnergySummary = (period = "day", deviceId, inverterId = null) =>
  getData(
    `/devices/devices/energy_summary/${qs({
      period,
      device: deviceId,
      ...(inverterId != null ? { inverter_id: inverterId } : {}),
    })}`
  );

export const fetchComparison = (range = "7d") =>
  getData(`/devices/devices/comparison/${qs({ range })}`);

// ---- Devices ----
export const fetchDevices = (params) => getList(`/devices/devices/${qs(params)}`);

export const fetchDevice = (id) => getData(`/devices/devices/${id}/`);

export const updateDevice = (id, data) => patchData(`/devices/devices/${id}/`, data);

// Empty name resets the inverter to "Inverter <n>".
export const renameUnit = (deviceId, unitId, name) =>
  patchData(`/devices/devices/${deviceId}/units/${unitId}/rename/`, { name });

export const fetchDeviceStatus = (id) => getData(`/devices/devices/${id}/status/`);

// A datalogger is a GATEWAY, not one machine: it fronts up to 247 Modbus
// slaves. These two power the drill-down — the unit list behind one logger,
// and that logger's whole-site rollup.
export const fetchDeviceUnits = (id) => getData(`/devices/devices/${id}/units/`);

export const fetchSiteSummary = (id) => getData(`/devices/devices/${id}/site-summary/`);

/** Latest live reading per device, keyed by device id. */
export const fetchLatestTelemetry = () => getData("/devices/devices/latest_telemetry/");

// Per-datalogger rollup for the fleet table: power SUMMED across a gateway's
// inverters, temperature AVERAGED. latest_telemetry/ returns the newest single
// reading, which on an 8-inverter gateway is one unit presented as the site.
export const fetchFleetSummary = () => getData("/devices/devices/fleet-summary/");

export const fetchFaults = (limit = 300) =>
  getData(`/devices/devices/faults/${qs({ limit })}`);

// ---- History ----
export const fetchReadings = (params) => getData(`/devices/readings/${qs(params)}`);

export const fetchAggregates = (params) => getData(`/devices/aggregates/${qs(params)}`);

export const fetchAnalytics = (params) =>
  getData(`/devices/aggregates/analytics/${qs(params)}`);

export const fetchUserSummary = () => getData("/devices/aggregates/user-summary/");

export const fetchUserTotal = () => getData("/devices/aggregates/user-total/");

// ---- Energy rollups for one device ----
export const fetchMonthlyEnergy = (id, year, month) =>
  getData(`/devices/devices/${id}/monthly_energy/${qs({ year, month })}`);

export const fetchYearlyEnergy = (id, year) =>
  getData(`/devices/devices/${id}/yearly_energy/${qs({ year })}`);

// ---- Energy meter (RS485) — runs in parallel with the inverter stream ----
export const fetchMeter = (deviceId, range = "24h", params = {}) =>
  getData(`/devices/devices/${deviceId}/meter/${qs({ range, ...params })}`);

// ---- Remote inverter control ----
// Physically starts / stops plant equipment. `confirm: true` is required by the
// backend so a stray request body can never operate an inverter; only call this
// from an explicit, user-confirmed action.
export const sendInverterCommand = (deviceId, unitId, cmd) =>
  postData(`/devices/devices/${deviceId}/units/${unitId}/command/`, { cmd, confirm: true });

export const fetchInverterCommands = (deviceId, unitId, limit = 10) =>
  getData(
    `/devices/devices/${deviceId}/commands/${qs({ unit_id: unitId ?? undefined, limit })}`
  );

// ---- PCS (battery power conversion system) — read-only monitoring ----
// A PCS is a separate stream from the PV inverters (schema `ornate-pcs-1`),
// stored in its own tables so its signed power never lands in generation
// figures. Values are kW / kvar / kVA as the logger sends them, NOT watts.
//
// There is deliberately no sendPcsCommand here. A PCS moves real power in and
// out of a battery; commands are only ever sent with the hardware engineer on
// site, and this round of the portal is monitoring only. The commands endpoint
// below lists the RESPONSES loggers publish (e.g. from the local panel).

/** Every PCS unit behind the user's dataloggers: {results: [...]}. */
export const fetchPcsFleet = () => getData("/devices/devices/pcs_fleet/");

/**
 * Units (latest values, status, info) plus a time series for one datalogger.
 * `range` 24h|3d|7d|30d, `interval` thins the series to one reading per N
 * minutes, `pcs_id` scopes the series to one unit on a multi-PCS logger.
 */
export const fetchPcs = (deviceId, { range = "24h", interval, page_size, pcs_id } = {}) =>
  getData(`/devices/devices/${deviceId}/pcs/${qs({ range, interval, page_size, pcs_id })}`);

/** Retained fault state (FW1..FW8, active[]) and raised/cleared event history. */
export const fetchPcsFaults = (deviceId, { pcs_id, limit = 200 } = {}) =>
  getData(`/devices/devices/${deviceId}/pcs/faults/${qs({ pcs_id, limit })}`);

/** Command responses the logger published on pcs/<n>/cmd/response. Read-only. */
export const fetchPcsCommands = (deviceId, { pcs_id, limit = 100 } = {}) =>
  getData(`/devices/devices/${deviceId}/pcs/commands/${qs({ pcs_id, limit })}`);

// ---- Ops ----
export const fetchMqttHealth = () => getData("/devices/mqtt/health/");

export const fetchDbHealth = () => getData("/devices/health/db/");

// Connection health for the pop-up notifier (pipeline: MQTT worker / broker /
// HiveMQ bridge / internet, plus one entry per device). Polled every 3 s per
// open tab by useSystemHealth, so the backend keeps it cheap (2 s cache).
export const getHealth = () => getData("/devices/health/");

export const fetchMe = () => getData("/auth/me/");

export const fetchManufacturers = () => getList("/devices/manufacturers/");

// ---- Firmware OTA (staff only) ----
export const fetchFirmwareReleases = () => getData("/devices/ota/releases/");
export const uploadFirmwareRelease = (formData, onUploadProgress) =>
  postForm("/devices/ota/releases/", formData, { onUploadProgress });
export const fetchOtaCampaigns = () => getData("/devices/ota/campaigns/");
export const fetchOtaCampaign = (id) => getData(`/devices/ota/campaigns/${id}/`);
export const createOtaCampaign = (body) => postData("/devices/ota/campaigns/", body);
export const otaCampaignAction = (id, action) =>
  postData(`/devices/ota/campaigns/${id}/${action}/`, {});
export const fetchOtaJobEvents = (campaignId, jobId) =>
  getData(`/devices/ota/campaigns/${campaignId}/jobs/${jobId}/events/`);
export const downloadFirmware = (releaseId, name) =>
  downloadFile(`/devices/ota/releases/${releaseId}/download/`, name);
export const downloadFirmwareAsset = (releaseId, assetId, name) =>
  downloadFile(`/devices/ota/releases/${releaseId}/assets/${assetId}/download/`, name);

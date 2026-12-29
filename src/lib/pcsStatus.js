import { OFFLINE_AFTER_MS } from "@/lib/deviceStatus";
import { formatNumber } from "@/lib/format";

// Everything the PCS screens need to turn a raw `ornate-pcs-1` value into words.
//
// Kept apart from deviceStatus.js on purpose. The inverter rules there count a
// unit "online" only while power > 0, and a PCS that is charging reports
// NEGATIVE power - run through the inverter rules, a battery charging at 30 kW
// would show as Offline. Nothing here is shared with the PV path for the same
// reason the backend keeps PCS readings out of DeviceReading.
//
// Units: PCS values arrive in kW / kvar / kVA exactly as the logger sends them
// (see PCS_API_CONTRACT.md). They are NOT watts. formatPower() in format.js
// expects watts, so handing it a PCS value would print "30 W" for 30 kW - use
// formatKw() below instead.

const DASH = "—";

/** A number, or null for anything that is not one. null is never turned into 0. */
export function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// ---- Operating state (IST / STATE) ----

// IST is the firmware's four-way summary of 0x605C + 0x6057. Tones follow the
// status vocabulary the rest of the app uses: green running, red fault, slate
// for a deliberate stop (stopped is not a problem), amber for anything else.
export const IST_META = {
  0: { label: "Stopped", tone: "slate" },
  1: { label: "Running", tone: "green" },
  2: { label: "Fault", tone: "red" },
  3: { label: "Other", tone: "amber" },
};

export const TONE_CLASSES = {
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  green: "bg-green-50 text-green-700 ring-green-100",
  red: "bg-red-50 text-red-700 ring-red-100",
  amber: "bg-amber-50 text-amber-700 ring-amber-100",
  orange: "bg-orange-50 text-orange-700 ring-orange-100",
  blue: "bg-blue-50 text-blue-700 ring-blue-100",
};

/** "RUNNING_GRID" -> "Running grid". The raw name stays available as a tooltip. */
export function humanizeState(name) {
  if (!name || typeof name !== "string") return null;
  const words = name.trim().toLowerCase().replace(/_+/g, " ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}

// Used only when IST is missing (a status message carries pcs_state but no IST).
function toneFromStateName(name) {
  const upper = String(name || "").toUpperCase();
  if (!upper) return null;
  if (upper.includes("FAULT")) return "red";
  if (upper.includes("RUN")) return "green";
  if (upper.includes("STOP")) return "slate";
  return "amber";
}

/**
 * Label and tone for the PCS operating state.
 *
 * IST decides the colour (it is the firmware's own classification); the STATE
 * name, when present, gives the more specific label - "Running grid" says more
 * than "Running". With neither, the result is a dash, never "Stopped": an
 * unread state and a stopped PCS are different things.
 */
export function pcsStateInfo({ ist, state } = {}) {
  const code = toNumber(ist);
  const meta = code != null ? IST_META[code] : null;
  const named = humanizeState(state);
  if (!meta && !named) return { label: DASH, tone: "slate", raw: null, known: false };
  return {
    label: named || meta?.label || `IST ${code}`,
    tone: meta?.tone || toneFromStateName(state) || "amber",
    raw: state || (code != null ? `IST ${code}` : null),
    known: true,
  };
}

// ---- Connection status (logger + PCS link + reading age) ----

function ageMs(iso, now) {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? now - t : null;
}

/**
 * The window a PCS reading counts as fresh for: the backend's
 * online_grace_minutes when the response carries it (the same window its own
 * online rule uses, stretched for slow loggers), else the app-wide
 * OFFLINE_AFTER_MS. Taken from the response so the client does not hardcode a
 * second, different window.
 */
export function pcsWindowMs(row) {
  const minutes = toNumber(row?.online_grace_minutes);
  return minutes != null && minutes > 0 ? minutes * 60 * 1000 : OFFLINE_AFTER_MS;
}

/**
 * One status in StatusBadge's vocabulary, from three separate signals:
 *
 *   logger_state      - the datalogger's own MQTT session (last will = offline)
 *   pcs_link          - whether the PCS answers the logger over Modbus
 *   last_received_at  - when the last merged data reading ARRIVED at the backend
 *
 * Two failures look alike from a distance and need different people:
 *   - logger online, PCS silent -> `stale` ("No Data"): the logger has power
 *     and internet; the problem is the Ethernet/RS485 side to the PCS. The
 *     logger publishes NO data while the PCS does not answer, so a fresh
 *     status with an old reading is exactly this case.
 *   - logger offline -> `offline`: power or connectivity at the logger itself.
 *
 * Freshness is judged on ARRIVAL time, never on last_reading_at. That one is
 * the TIMESTAMP inside the payload, from the logger's clock, and Hopewind
 * loggers are known to run hours off arrival: aged against the browser clock,
 * a logger whose readings land every minute would show "PCS not answering,
 * check the Ethernet/RS485 link" and send the engineer to the wrong place.
 * last_reading_at stays for display. Only a response from before the backend
 * sent last_received_at falls back to it.
 */
export function pcsConnectionStatus(row, now = Date.now()) {
  if (!row) return { status: "unknown", reason: "No status received yet" };
  const windowMs = pcsWindowMs(row);
  const arrivedAt = row.last_received_at !== undefined ? row.last_received_at : row.last_reading_at;
  const readingAge = ageMs(arrivedAt, now);
  const loggerAge = ageMs(row.logger_last_seen_at, now);
  const readingFresh = readingAge != null && readingAge < windowMs;
  const link = row.pcs_link ? String(row.pcs_link).toUpperCase() : null;
  const linkUp = link == null || link === "ONLINE";
  const loggerUp =
    row.logger_state === "online" ||
    (row.logger_state !== "offline" && loggerAge != null && loggerAge < windowMs);

  if (readingFresh && linkUp) return { status: "live", reason: "PCS readings arriving" };
  if (loggerUp) {
    return {
      status: "stale",
      reason: link && link !== "ONLINE"
        ? `Logger online, PCS not answering (link ${link})`
        : "Logger online, PCS not answering",
    };
  }
  if (row.logger_state === "offline" || row.logger_last_seen_at || row.last_reading_at) {
    return { status: "offline", reason: "Logger offline" };
  }
  return { status: "unknown", reason: "No status received yet" };
}

// ---- Fault reset classes ----

// What clears a fault, in words a site technician acts on. The CSV's own
// "What to do" text is shown beside this when the backend sends it; the hint
// here is the fallback and the tooltip.
export const RESET_CLASSES = {
  COMMAND: {
    label: "Reset by command",
    tone: "amber",
    hint: "Fix the cause, stop the PCS, then reset it.",
  },
  AUTO: {
    label: "Clears itself",
    tone: "blue",
    hint: "Clears by itself once the condition is gone.",
  },
  POWER_OFF: {
    label: "Power cycle",
    tone: "orange",
    hint: "Power the PCS off and on.",
  },
  MANUFACTURER: {
    label: "Manufacturer",
    tone: "red",
    hint: "Do not reset. Contact the manufacturer.",
  },
};

export function resetClassInfo(reset) {
  const key = reset ? String(reset).toUpperCase() : null;
  return (
    RESET_CLASSES[key] || {
      label: key || "Unknown",
      tone: "slate",
      hint: "Reset class not reported.",
    }
  );
}

export const isManufacturerFault = (reset) => String(reset || "").toUpperCase() === "MANUFACTURER";

// ---- Enumerations from the protocol doc ----

const decode = (table, value) => {
  const code = toNumber(value);
  if (code == null) return DASH;
  return table[code] ?? `Unknown (${code})`;
};

export const DERATE_FLAGS = {
  0: "None",
  1: "IGBT temperature",
  2: "Ambient temperature",
  3: "IGBT and ambient temperature",
};
export const decodeDerateFlag = (value) => decode(DERATE_FLAGS, value);

export const PHASE_SEQUENCES = { 0: "Positive", 1: "Negative" };
export const decodePhaseSequence = (value) => decode(PHASE_SEQUENCES, value);

export const PCS_MODES = { 0: "DC voltage source", 1: "AC current source" };
export const decodeMode = (value) => decode(PCS_MODES, value);

/** True when the PCS is derating for temperature (DERATEFLAG non-zero). */
export const isDerating = (flag) => {
  const code = toNumber(flag);
  return code != null && code !== 0;
};

// ---- Power and units ----

/** "30.00 kW". Values are already kW - no scaling. null -> "—". */
export function formatKw(value, unit = "kW", digits = 2) {
  const number = toNumber(value);
  if (number == null) return DASH;
  return `${formatNumber(number, digits)}${unit ? ` ${unit}` : ""}`;
}

/** Any PCS reading with its unit; null -> "—", never 0. */
export function fmtValue(value, unit, digits = 2) {
  return formatKw(value, unit, digits);
}

/**
 * Charge / discharge from a signed PCS power (POW, POWR, PSET...).
 *
 * The protocol signs it + discharge, - charge. A bare "-30 kW" invites the
 * wrong reading (is minus "into" or "out of" the battery?), so the screens show
 * the word and the absolute value: "Charging 30.00 kW".
 */
export function powerDirection(kw) {
  const number = toNumber(kw);
  if (number == null) return { word: null, abs: null, tone: "slate", signed: null };
  if (number > 0) return { word: "Discharging", abs: number, tone: "orange", signed: number };
  if (number < 0) return { word: "Charging", abs: -number, tone: "green", signed: number };
  return { word: "Idle", abs: 0, tone: "slate", signed: 0 };
}

/** "Charging 30.00 kW" / "Idle 0.00 kW" / "—". */
export function formatPowerFlow(kw, unit = "kW", digits = 2) {
  const dir = powerDirection(kw);
  if (dir.word == null) return DASH;
  return `${dir.word} ${formatKw(dir.abs, unit, digits)}`;
}

/** Fault word as four hex digits: 256 -> "0x0100". */
export function formatHexWord(value) {
  const number = toNumber(value);
  if (number == null) return DASH;
  return `0x${(number >>> 0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Booleans from the status message as words; null stays a dash. */
export function yesNo(value) {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return DASH;
}

/** Seconds as "3 d 4 h" / "5 h 12 m" / "42 s". */
export function formatDuration(seconds) {
  const s = toNumber(seconds);
  if (s == null) return DASH;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} m ${Math.round(s % 60)} s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} m`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/**
 * A reading object flattened for TrendChart, which reads `row[key]`. The
 * contract nests the PCS values under `values`; spreading them next to the
 * timestamp keeps TrendChart unchanged.
 */
export function flattenReading(reading) {
  if (!reading) return null;
  return { timestamp: reading.timestamp, pcs_id: reading.pcs_id, ...(reading.values || {}) };
}

/** Display name of one PCS unit: its given name, else "PCS <n>". */
export function pcsUnitLabel(unit) {
  const name = typeof unit?.name === "string" ? unit.name.trim() : "";
  return name || `PCS ${unit?.pcs_id ?? "?"}`;
}

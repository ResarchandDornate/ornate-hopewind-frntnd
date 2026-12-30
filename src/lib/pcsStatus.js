import { OFFLINE_AFTER_MS } from "@/lib/deviceStatus";
import { formatNumber } from "@/lib/format";
import { PCS_FAULT_GROUPS, PCS_FAULT_TABLE, PCS_RESET_TODO } from "@/lib/pcsFaults";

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

function toMs(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
}

function ageMs(iso, now) {
  const t = toMs(iso);
  return t == null ? null : now - t;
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
 * True when the broker delivered the logger's Last Will AFTER the newest thing
 * it sent (data or a status heartbeat).
 *
 * `device` is the Device record (link_state / link_state_since /
 * last_heard_at from DeviceSerializer). The backend's online rule keeps a
 * logger online for the whole grace window after a will - right for an
 * inverter logger, wrong for a PCS: a will newer than the logger's last word
 * means it is gone, and showing "Online" over a frozen reading for 25 minutes
 * sends nobody anywhere. So a PCS logger goes offline the moment the will is
 * newer than its data.
 */
export function lastWillOffline(device, row) {
  if (!device || device.link_state !== "offline") return false;
  const will = toMs(device.link_state_since);
  if (will == null) return false;
  const last = Math.max(
    toMs(device.last_heard_at) ?? 0,
    toMs(row?.logger_last_seen_at) ?? 0,
    toMs(row?.last_received_at) ?? 0
  );
  return will > last;
}

/**
 * One status in StatusBadge's vocabulary, from three separate signals:
 *
 *   logger_state      - the datalogger's own MQTT session (last will = offline)
 *   pcs_link          - whether the PCS answers the logger over Modbus
 *   last_received_at  - when the last merged data reading ARRIVED at the backend
 *
 * Options: `link` - the PCS link to judge by (defaults to row.pcs_link; the
 * detail page passes the logger-wide status from loggerStatusOf), `device` -
 * the Device record, for the Last Will rule above, `now`.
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
 *
 * units_configured / units_answering (DeviceSerializer) are inverter fields -
 * how many Modbus inverters answer - and mean nothing for a PCS logger. They
 * are deliberately not read here.
 */
export function pcsConnectionStatus(row, { link, device, now = Date.now() } = {}) {
  if (!row) return { status: "unknown", reason: "No status received yet" };
  if (lastWillOffline(device, row)) {
    return {
      status: "offline",
      reason: `Logger disconnected (broker Last Will at ${new Date(toMs(device.link_state_since)).toLocaleString()})`,
    };
  }
  const windowMs = pcsWindowMs(row);
  const arrivedAt = row.last_received_at !== undefined ? row.last_received_at : row.last_reading_at;
  const readingAge = ageMs(arrivedAt, now);
  const loggerAge = ageMs(row.logger_last_seen_at, now);
  const readingFresh = readingAge != null && readingAge < windowMs;
  const linkValue = link !== undefined ? link : row.pcs_link;
  const linkName = linkValue ? String(linkValue).toUpperCase() : null;
  const linkUp = linkName == null || linkName === "ONLINE";
  const loggerUp =
    row.logger_state === "online" ||
    (row.logger_state !== "offline" && loggerAge != null && loggerAge < windowMs);

  if (readingFresh && linkUp) return { status: "live", reason: "PCS readings arriving" };
  if (loggerUp) {
    return {
      status: "stale",
      reason: linkName && linkName !== "ONLINE"
        ? `Logger online, PCS not answering (link ${linkName})`
        : "Logger online, no recent PCS reading",
    };
  }
  if (row.logger_state === "offline" || row.logger_last_seen_at || row.last_reading_at) {
    return { status: "offline", reason: "Logger offline" };
  }
  return { status: "unknown", reason: "No status received yet" };
}

// ---- Logger-wide status (stored on the pcs_id=1 unit only) ----

/**
 * The status topic carries no PCS index, so the backend keeps the logger's
 * status message on the pcs_id=1 unit only. Every other unit has status null,
 * or only {state: "offline"} after a Last Will. Its fields (state, pcs_link,
 * pcs_error, uplink, fw, heartbeat, poll counters...) describe the LOGGER, so
 * a unit without its own falls back to pcs 1's, with whatever the unit does
 * carry laid on top.
 */
export function loggerStatusOf(units, unit) {
  if (!unit) return { status: null, at: null };
  const first = unit.pcs_id === 1 ? null : (units || []).find((u) => u.pcs_id === 1);
  if (!first?.status) return { status: unit.status ?? null, at: unit.status_updated_at ?? null };
  const own = unit.status || {};
  const at =
    (toMs(unit.status_updated_at) ?? 0) > (toMs(first.status_updated_at) ?? 0)
      ? unit.status_updated_at
      : first.status_updated_at;
  return { status: { ...first.status, ...own }, at };
}

/** Same for pcs_fleet rows: a pcs_id >= 2 row takes the logger-wide fields from its logger's pcs 1 row when missing. */
export function withLoggerStatus(rows) {
  const list = rows || [];
  const first = new Map(list.filter((r) => r.pcs_id === 1).map((r) => [r.device_id, r]));
  return list.map((row) => {
    const p = row.pcs_id === 1 ? null : first.get(row.device_id);
    if (!p) return row;
    return {
      ...row,
      pcs_link: row.pcs_link ?? p.pcs_link,
      pcs_state: row.pcs_state ?? p.pcs_state,
      pcs_age_s: row.pcs_age_s ?? p.pcs_age_s,
      uplink: row.uplink ?? p.uplink,
      fw: row.fw ?? p.fw,
      ...(row.pcs_error == null && p.pcs_error !== undefined ? { pcs_error: p.pcs_error } : {}),
    };
  });
}

/** The status message's pcs_error text, or null. */
export const pcsErrorOf = (status) => (status?.pcs_error ? String(status.pcs_error) : null);

// ---- Fault reset classes ----

// What clears a fault, in words a site technician acts on. The CSV's own
// "What to do" text is shown beside this when the backend sends it; the hint
// here is the fallback and the tooltip.
export const RESET_CLASSES = {
  COMMAND: {
    label: "Reset by command",
    tone: "amber",
    hint: `${PCS_RESET_TODO.COMMAND}.`,
  },
  AUTO: {
    label: "Clears itself",
    tone: "blue",
    hint: `${PCS_RESET_TODO.AUTO} once the condition is gone.`,
  },
  POWER_OFF: {
    label: "Power cycle",
    tone: "orange",
    hint: `${PCS_RESET_TODO.POWER_OFF}.`,
  },
  MANUFACTURER: {
    label: "Manufacturer",
    tone: "red",
    hint: `${PCS_RESET_TODO.MANUFACTURER}.`,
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

const bitsSet = (n) => Array.from({ length: 16 }, (_, b) => b).filter((b) => (n >> b) & 1);

// Register meanings from PCS_REGISTER_MAP.csv. Each decoder returns words for
// the screen; the raw value stays in the row's tooltip for checking.

/** 0x605C grid-connection state (newer PCS software only). */
export const GRID_STATES = {
  0: "Stopped",
  1: "Starting",
  2: "Standby",
  3: "Off-grid",
  4: "Grid-connected",
  5: "Fault",
  6: "Commissioning",
};
export const decodeGridState = (value) => decode(GRID_STATES, value);

/**
 * 0x6057 operating status bits: 0 stopped; bit 0 with bit 1 starting, bit 2
 * standby, bit 3 off-grid / DC voltage source, bit 8 grid-connected, bit 6
 * fault. Every set bit is named; an undocumented one shows as "bit n".
 */
export function decodeOpStatus(value) {
  const n = toNumber(value);
  if (n == null) return DASH;
  if (n === 0) return "Stopped";
  const out = [];
  const known = new Set();
  if ((n & 0b11) === 0b11) {
    out.push("Starting");
    known.add(0).add(1);
  }
  const names = { 2: "Standby", 3: "Off-grid / DC voltage source", 6: "Fault", 8: "Grid-connected" };
  for (const bit of bitsSet(n)) {
    if (known.has(bit)) continue;
    out.push(names[bit] ?? `bit ${bit}`);
  }
  return out.join(", ");
}

/**
 * 0x021A STS grid status: bits 0-1 1 normal / 3 abnormal; bit 2 synchronized;
 * bit 3 non-standard mode; bit 4 bypass SCR fault. `bad` flags the states an
 * engineer has to act on.
 */
export function decodeStsGrid(value) {
  const n = toNumber(value);
  if (n == null) return { text: DASH, bad: false };
  const grid = n & 0b11;
  const parts = [
    grid === 1 ? "Grid normal" : grid === 3 ? "Grid abnormal" : `Grid state ${grid}`,
    n & 4 ? "synchronized" : "not synchronized",
  ];
  if (n & 8) parts.push("non-standard mode");
  if (n & 16) parts.push("bypass SCR fault");
  const extra = bitsSet(n).filter((bit) => bit > 4);
  if (extra.length) parts.push(extra.map((bit) => `bit ${bit}`).join(", "));
  return { text: parts.join(", "), bad: grid === 3 || Boolean(n & 16) };
}

const ON_OFF = { 0: "Off", 1: "On" };
/** 0x0219 STS conduction status. */
export const decodeStsOn = (value) => decode(ON_OFF, value);
/** Plain enable flags (ISLANDEN, COM2EN, PHASECTL...). */
export const onOff = (value) => decode(ON_OFF, value);
/** 0x500B start / stop register as last read back. */
export const decodeRunCmd = (value) => decode({ 0: "Stop", 1: "Start" }, value);
/** 0x501C wiring type. */
export const decodeWiring = (value) => decode({ 0: "Three-phase four-wire", 1: "Three-phase three-wire" }, value);
/** 0x5066 off-grid / grid-connected mode. */
export const decodeOffGridMode = (value) => decode({ 0: "Grid-connected", 1: "Off-grid" }, value);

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
 * Charge / discharge from a signed PCS power or battery / DC current (POW,
 * POWR, PSET, DCKW, IBAT, IDC...).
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

// ---- Fault words ----

/** FW1..FW8 = registers 0x1700..0x1707, with their group names. */
export const FAULT_WORDS = PCS_FAULT_GROUPS.map((group, index) => ({
  label: `FW${index + 1}`,
  register: `0x${(0x1700 + index).toString(16).toUpperCase()}`,
  group,
}));

const FAULT_INDEX = new Map(
  PCS_FAULT_TABLE.map(([word, bit, name, reset]) => [`${(0x1700 + word).toString(16)}.${bit}`, { word, bit, name, reset }])
);

/** "1706.8" (also "0x1706.8") -> the fault-table row, with nulls for an unknown code. */
export function describeFault(code) {
  const key = String(code ?? "").toLowerCase().replace(/^0x/, "");
  const hit = FAULT_INDEX.get(key);
  const [register, bit] = key.split(".");
  return {
    code: key,
    register: register ? `0x${register.toUpperCase()}` : null,
    bit: bit != null && bit !== "" ? Number(bit) : null,
    group: hit ? PCS_FAULT_GROUPS[hit.word] : null,
    name: hit?.name ?? null,
    reset: hit?.reset ?? null,
    what_to_do: hit ? PCS_RESET_TODO[hit.reset] : null,
  };
}

/**
 * Every active fault: the message's `active` list (with the backend's names)
 * merged with EVERY set bit of FW1..FW8 decoded through the fault table. The
 * logger caps a message at 960 bytes and drops faults that do not fit
 * (`not_shown`), but the words still carry every bit - this is how those
 * faults get a name. `fromWordsOnly` marks the ones missing from the message.
 */
export function activeFaults(active, words) {
  const out = [];
  const seen = new Set();
  for (const fault of Array.isArray(active) ? active : []) {
    const d = describeFault(fault?.code);
    seen.add(d.code);
    out.push({
      ...fault,
      name: fault.name || d.name,
      reset: fault.reset || d.reset,
      what_to_do: fault.what_to_do || d.what_to_do,
      group: fault.group || d.group,
      register: fault.register || d.register,
      bit: fault.bit ?? d.bit,
    });
  }
  (Array.isArray(words) ? words : []).forEach((word, index) => {
    const n = toNumber(word);
    if (!n || index > 7) return;
    for (const bit of bitsSet(n)) {
      const code = `${(0x1700 + index).toString(16)}.${bit}`;
      if (seen.has(code)) continue;
      seen.add(code);
      const d = describeFault(code);
      out.push({
        code,
        since: null,
        reset: d.reset,
        register: d.register,
        bit,
        group: d.group ?? PCS_FAULT_GROUPS[index],
        name: d.name ?? `Reserved bit ${bit} of ${FAULT_WORDS[index].label}`,
        what_to_do: d.what_to_do,
        fromWordsOnly: true,
      });
    }
  });
  return out;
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

"use client";

import { Activity, Info, Radio } from "lucide-react";

import { PcsStateChip, PowerFlow } from "@/components/pcs/PcsChips";
import { ParamGrid } from "@/components/ParameterPanels";
import { Card, EmptyState } from "@/components/ui";
import { formatDateTime, formatNumber } from "@/lib/format";
import {
  decodeDerateFlag,
  decodeMode,
  decodePhaseSequence,
  fmtValue,
  formatDuration,
  formatPowerFlow,
  isDerating,
  toNumber,
  yesNo,
} from "@/lib/pcsStatus";

/**
 * Live readout of one PCS, grouped the way the logger sends it: the four data
 * parts AC / POWER / DC / STATUS each get a panel. A value the PCS did not
 * report renders "—", never 0 - a 0 V phase is a fault, a "—" phase is a part
 * that has not arrived.
 */

const DASH = "—";

const raw = (value) => (value === null || value === undefined || value === "" ? DASH : String(value));

/** Small R/Y/B table, styled like MeterPanel's per-phase rows. */
function PhaseTable({ columns, rows }) {
  return (
    <div className="scrollbar-thin mt-5 -mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[420px] text-sm">
        <thead>
          <tr className="hud-label text-left">
            <th className="py-2 pr-3">Phase</th>
            {columns.map((column) => (
              <th key={column} className="py-2 pr-3 text-right">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {rows.map((row) => (
            <tr key={row.phase}>
              <td className="py-2 pr-3 font-semibold text-slate-900">{row.phase}</td>
              {row.cells.map((cell, index) => (
                <td key={columns[index]} className="py-2 pr-3 text-right text-slate-700">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AcPanel({ v }) {
  return (
    <Card title="AC" subtitle="Grid side · part 1">
      <ParamGrid
        rows={[
          { label: "Grid frequency", value: fmtValue(v.FRQ, "Hz", 2) },
          { label: "Phase sequence", value: decodePhaseSequence(v.PSEQ), title: "PSEQ: 0 positive, 1 negative" },
          { label: "Total power factor", value: fmtValue(v.PF, "", 3) },
        ]}
      />
      <PhaseTable
        columns={["V (L-N)", "V (L-L)", "Current", "Inductor", "PF"]}
        rows={[
          { phase: "R", cells: [fmtValue(v.VRN, "V", 1), <>{fmtValue(v.VRY, "V", 1)} <span className="text-[11px] text-slate-400">RY</span></>, fmtValue(v.IR, "A", 1), fmtValue(v.ILR, "A", 1), fmtValue(v.PFR, "", 3)] },
          { phase: "Y", cells: [fmtValue(v.VYN, "V", 1), <>{fmtValue(v.VYB, "V", 1)} <span className="text-[11px] text-slate-400">YB</span></>, fmtValue(v.IY, "A", 1), fmtValue(v.ILY, "A", 1), fmtValue(v.PFY, "", 3)] },
          { phase: "B", cells: [fmtValue(v.VBN, "V", 1), <>{fmtValue(v.VBR, "V", 1)} <span className="text-[11px] text-slate-400">BR</span></>, fmtValue(v.IB, "A", 1), fmtValue(v.ILB, "A", 1), fmtValue(v.PFB, "", 3)] },
        ]}
      />
    </Card>
  );
}

function PowerPanel({ v }) {
  const derating = isDerating(v.DERATEFLAG);
  return (
    <Card title="Power" subtitle="Part 2 · + discharge, − charge">
      <ParamGrid
        rows={[
          { label: "Active power", value: formatPowerFlow(v.POW), title: "POW, + discharge / − charge" },
          { label: "Reactive power", value: fmtValue(v.RPOW, "kvar"), title: "RPOW, + inductive" },
          { label: "Apparent power", value: fmtValue(v.APOW, "kVA") },
          { label: "Power factor", value: fmtValue(v.PF, "", 3) },
          { label: "P setpoint", value: formatPowerFlow(v.PSET), title: "PSET, the setpoint held in the PCS" },
          { label: "Q setpoint", value: fmtValue(v.QSET, "kvar") },
          { label: "Derating factor", value: fmtValue(v.DERATE, "", 3), title: "1 = no derating" },
          {
            label: "Derating cause",
            value: decodeDerateFlag(v.DERATEFLAG),
            title: derating ? "The PCS is limiting its output for temperature" : undefined,
          },
        ]}
      />
      <PhaseTable
        columns={["Active", "Reactive", "Apparent"]}
        rows={[
          { phase: "R", cells: [<PowerFlow key="p" kw={v.POWR} />, fmtValue(v.RPOWR, "kvar"), fmtValue(v.APOWR, "kVA")] },
          { phase: "Y", cells: [<PowerFlow key="p" kw={v.POWY} />, fmtValue(v.RPOWY, "kvar"), fmtValue(v.APOWY, "kVA")] },
          { phase: "B", cells: [<PowerFlow key="p" kw={v.POWB} />, fmtValue(v.RPOWB, "kvar"), fmtValue(v.APOWB, "kVA")] },
        ]}
      />
    </Card>
  );
}

function DcPanel({ v }) {
  const stsGrid = toNumber(v.STSGRID);
  return (
    <Card title="DC & temperatures" subtitle="Battery side · part 3">
      <ParamGrid
        rows={[
          { label: "Battery voltage", value: fmtValue(v.VBAT, "V", 1) },
          { label: "Battery current", value: fmtValue(v.IBAT, "A", 1) },
          { label: "DC power", value: fmtValue(v.DCKW, "kW") },
          { label: "Total DC current", value: fmtValue(v.IDC, "A", 1) },
          { label: "DC bus", value: fmtValue(v.VBUS, "V", 1) },
          { label: "Bus + / −", value: v.VBUSP == null && v.VBUSN == null ? DASH : `${fmtValue(v.VBUSP, "", 1)} / ${fmtValue(v.VBUSN, "V", 1)}` },
          { label: "IGBT temp", value: fmtValue(v.TIGBT, "°C", 1) },
          { label: "Ambient temp", value: fmtValue(v.TAMB, "°C", 1) },
          { label: "Inductor temp", value: fmtValue(v.TIND, "°C", 1) },
          {
            label: "Insulation Rx",
            value: fmtValue(v.INSRX, "kΩ", 0),
            title: "Insulation resistance; a falling value points at moisture or damage",
          },
          { label: "Insulation Ry", value: fmtValue(v.INSRY, "kΩ", 0) },
          { label: "STS conducting", value: raw(v.STSON) },
          {
            label: "STS grid bits",
            value: stsGrid == null ? DASH : `${stsGrid} (0x${(stsGrid >>> 0).toString(16).toUpperCase().padStart(4, "0")})`,
          },
        ]}
      />
      {/* SOC and SOH are always null in this protocol: the PCS has no such
          registers. Saying so here stops anyone reading the dash as a fault. */}
      <p className="mt-4 text-xs text-slate-400">
        State of charge and state of health are not available from the PCS; they come from the
        battery&apos;s BMS.
      </p>
    </Card>
  );
}

function StatusEnergyPanel({ v }) {
  const energy = (value) => fmtValue(value, "kWh", 1);
  return (
    <Card title="Status & energy" subtitle="Part 4 · the PCS's own counters">
      <ParamGrid
        rows={[
          { label: "State", value: <PcsStateChip ist={v.IST} state={v.STATE} />, title: v.STATE || undefined },
          { label: "IST", value: raw(v.IST), title: "0 stopped, 1 running, 2 fault, 3 other" },
          { label: "Active faults", value: raw(v.FAULTS) },
          { label: "Mode", value: decodeMode(v.MODE), title: "MODE: 0 DC voltage source, 1 AC current source" },
          { label: "Operating status", value: raw(v.OPSTATUS), title: "0x6057, raw" },
          { label: "Grid state", value: raw(v.GRIDSTATE), title: "0x605C, raw" },
          { label: "Run command", value: raw(v.RUNCMD), title: "0x500B start/stop register, raw" },
        ]}
      />
      <PhaseTable
        columns={["Charge today", "Discharge today", "Charge lifetime", "Discharge lifetime"]}
        rows={[
          { phase: "AC", cells: [energy(v.KWHACCHGD), energy(v.KWHACDISD), energy(v.KWHACCHG), energy(v.KWHACDIS)] },
          { phase: "DC", cells: [energy(v.KWHDCCHGD), energy(v.KWHDCDISD), energy(v.KWHDCCHG), energy(v.KWHDCDIS)] },
        ]}
      />
    </Card>
  );
}

/** The four data-part panels for one reading. */
export function PcsLivePanels({ reading }) {
  if (!reading) {
    return (
      <Card title="Live values">
        <EmptyState
          icon={Activity}
          title="No PCS reading yet"
          hint="The logger publishes data only while the PCS answers it. Check the status card: a logger that is online but shows no PCS link cannot read the PCS."
          className="h-40"
        />
      </Card>
    );
  }

  const v = reading.values || {};
  const parts = Array.isArray(reading.parts) ? reading.parts : null;
  const missing = parts ? [1, 2, 3, 4].filter((part) => !parts.includes(part)) : [];
  const PART_NAMES = { 1: "AC", 2: "power", 3: "DC", 4: "status" };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        <span>
          Reading of {formatDateTime(reading.timestamp)}
          {reading.timestamp_is_estimated ? " (logger clock not set — arrival time)" : ""}
        </span>
        {reading.queued_offline && (
          <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
            Sent late from the logger&apos;s backlog
          </span>
        )}
        {missing.length > 0 && (
          // A reading merges four messages. One that never arrived leaves its
          // whole panel as dashes - say which, so nobody reads them as faults.
          <span className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">
            Missing part {missing.map((part) => `${part} (${PART_NAMES[part]})`).join(", ")}
          </span>
        )}
        {reading.uplink && <span>via {reading.uplink}</span>}
        {reading.source && <span>PCS port {reading.source}</span>}
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <AcPanel v={v} />
        <PowerPanel v={v} />
        <DcPanel v={v} />
        <StatusEnergyPanel v={v} />
      </div>
    </div>
  );
}

/** The logger's retained status message for this unit (units[].status). */
export function PcsStatusCard({ unit }) {
  const s = unit?.status || null;
  if (!s) {
    return (
      <Card title="Logger & link status">
        <EmptyState icon={Radio} title="No status message received yet" className="h-40" />
      </Card>
    );
  }
  const link = s.pcs_link ? String(s.pcs_link).toUpperCase() : null;
  const pollOk = toNumber(s.poll_ok);
  const pollFail = toNumber(s.poll_fail);
  const pollTotal = pollOk != null && pollFail != null ? pollOk + pollFail : null;

  return (
    <Card
      title="Logger & link status"
      subtitle={`Status message of ${formatDateTime(unit.status_updated_at)}`}
    >
      <ParamGrid
        rows={[
          { label: "Logger", value: raw(s.state ?? unit.logger_state) },
          {
            label: "PCS link",
            value: link ? (
              <span className={link === "ONLINE" ? "text-green-700" : "text-amber-700"}>{link}</span>
            ) : (
              DASH
            ),
            title: "Whether the PCS answers the logger",
          },
          { label: "PCS state", value: <PcsStateChip state={s.pcs_state} /> },
          { label: "Reading age", value: s.pcs_age_s == null ? DASH : formatDuration(s.pcs_age_s) },
          { label: "PCS address", value: raw(s.pcs_peer) },
          { label: "PCS error", value: raw(s.pcs_error) },
          { label: "Faults", value: raw(s.faults) },
          { label: "Uplink", value: raw(s.uplink), title: "Commands and firmware updates need WiFi; GSM only sends" },
          { label: "PCS port", value: raw(s.source) },
          { label: "Firmware", value: raw(s.fw) },
          { label: "Buffered readings", value: raw(s.buffered), title: "Readings stored in flash, waiting to be sent" },
          { label: "Uptime", value: formatDuration(s.uptime_s) },
          {
            label: "Polls ok / failed",
            value: pollOk == null && pollFail == null ? DASH : `${raw(pollOk)} / ${raw(pollFail)}`,
            title:
              pollTotal && pollFail != null
                ? `${formatNumber((pollFail / pollTotal) * 100, 1)} % of Modbus polls failed`
                : undefined,
          },
          { label: "Free heap", value: s.free_heap == null ? DASH : `${formatNumber(s.free_heap, 0)} B` },
          { label: "Heartbeat", value: yesNo(s.heartbeat) },
          { label: "Local control", value: yesNo(s.control_local) },
          { label: "Remote control", value: yesNo(s.control_remote), title: "Control over MQTT enabled at the logger" },
        ]}
      />
    </Card>
  );
}

// Flags in the info message that are plain enable bits.
const ENABLE_KEYS = new Set(["ISLANDEN", "COM2EN", "COM3EN", "HBEN"]);
const onOff = (value) => {
  const n = toNumber(value);
  if (n == null) return DASH;
  return n ? "On" : "Off";
};

// Info keys shown with a proper label; anything else the logger adds later is
// still listed below them, raw, so a new field is visible before the UI knows it.
const INFO_ROWS = [
  ["PMAXCHG", "PCS max charge", (v) => fmtValue(v, "kW")],
  ["PMAXDIS", "PCS max discharge", (v) => fmtValue(v, "kW")],
  ["site_max_charge_kw", "Site max charge", (v) => fmtValue(v, "kW")],
  ["site_max_discharge_kw", "Site max discharge", (v) => fmtValue(v, "kW")],
  ["site_max_kvar", "Site max reactive", (v) => fmtValue(v, "kvar")],
  ["site_max_kva", "Site max apparent", (v) => fmtValue(v, "kVA")],
  ["COMMTIMEOUT", "Comm timeout", (v) => fmtValue(v, "s", 0)],
  ["OPMODESET", "Operating mode set", raw],
  ["WIRING", "Wiring", raw],
  ["PHASECTL", "Phase control", raw],
  ["OFFGRIDMODE", "Off-grid mode", raw],
  ["ISLANDEN", "Islanding", onOff],
  ["COM2EN", "COM2", onOff],
  ["COM3EN", "COM3", onOff],
  ["HBEN", "Heartbeat", onOff],
];
const SKIP = new Set(["ASN", "DSPVER", "CPLDVER", ...INFO_ROWS.map(([key]) => key)]);

/** Nameplate and settings from the retained info message (units[].info). */
export function PcsDeviceDetails({ unit }) {
  const info = unit?.info || {};
  const extra = Object.keys(info).filter((key) => !SKIP.has(key));
  const hasAny = unit?.asn || unit?.dsp_ver || unit?.cpld_ver || Object.keys(info).length > 0;

  return (
    <Card
      title="Device details"
      subtitle={unit?.info_updated_at ? `Info message of ${formatDateTime(unit.info_updated_at)}` : "From the PCS info message"}
    >
      {!hasAny ? (
        <EmptyState icon={Info} title="No info message received yet" hint="The logger sends it after start, hourly, and after a settings change." className="h-40" />
      ) : (
        <ParamGrid
          rows={[
            { label: "ASN (serial)", value: raw(unit.asn ?? info.ASN) },
            { label: "DSP version", value: raw(unit.dsp_ver ?? info.DSPVER) },
            { label: "CPLD version", value: raw(unit.cpld_ver ?? info.CPLDVER) },
            ...INFO_ROWS.map(([key, label, render]) => ({
              label,
              value: render(info[key]),
              title: ENABLE_KEYS.has(key) ? `${key} (enable flag)` : key,
            })),
            ...extra.map((key) => {
              const value = info[key];
              return {
                label: key,
                value: value !== null && typeof value === "object" ? JSON.stringify(value) : raw(value),
                title: key,
              };
            }),
          ]}
        />
      )}
    </Card>
  );
}

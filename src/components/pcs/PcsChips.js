"use client";

import { ArrowDownToLine, ArrowUpFromLine, Minus } from "lucide-react";

import {
  TONE_CLASSES,
  formatKw,
  pcsStateInfo,
  powerDirection,
  resetClassInfo,
} from "@/lib/pcsStatus";

const chip =
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 whitespace-nowrap";

/** PCS operating state pill: running green, stopped slate, fault red, other amber. */
export function PcsStateChip({ ist, state }) {
  const info = pcsStateInfo({ ist, state });
  if (!info.known) return <span className="text-slate-400">—</span>;
  return (
    <span className={`${chip} ${TONE_CLASSES[info.tone]}`} title={info.raw || undefined}>
      {info.label}
    </span>
  );
}

/**
 * What clears a fault. MANUFACTURER is the one that matters most - resetting
 * it can damage the PCS - so its chip says so in the tooltip and the faults
 * panel repeats it in the row itself.
 */
export function ResetChip({ reset }) {
  const info = resetClassInfo(reset);
  return (
    <span className={`${chip} ${TONE_CLASSES[info.tone]}`} title={info.hint}>
      {info.label}
    </span>
  );
}

/**
 * Signed PCS power or battery / DC current as a word plus the absolute value,
 * so "-30" is never left for the reader to interpret: "Charging 30.00 kW",
 * "Discharging 12.5 A". The protocol signs all of them + discharge, - charge.
 * Colour is a second channel only - the word carries the meaning.
 */
export function PowerFlow({ kw, unit = "kW", digits = 2, className = "" }) {
  const dir = powerDirection(kw);
  if (dir.word == null) return <span className={`text-slate-400 ${className}`}>—</span>;
  const Icon = dir.word === "Discharging" ? ArrowUpFromLine : dir.word === "Charging" ? ArrowDownToLine : Minus;
  const colour =
    dir.word === "Discharging" ? "text-orange-600" : dir.word === "Charging" ? "text-green-700" : "text-slate-500";
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}
      title="+ discharge / − charge"
    >
      <Icon size={13} className={colour} aria-hidden="true" />
      <span className={`text-xs font-semibold ${colour}`}>{dir.word}</span>
      <span className="tabular-nums text-slate-900">{formatKw(dir.abs, unit, digits)}</span>
    </span>
  );
}

/** Status of a logged PCS command response. Done only at COMPLETED. */
const COMMAND_TONES = {
  COMPLETED: "green",
  REJECTED: "red",
  FAILED: "red",
  TIMEOUT: "red",
  ABORTED: "amber",
  QUEUED: "blue",
  EXECUTING: "blue",
};

export function CommandStatusChip({ status }) {
  if (!status) return <span className="text-slate-400">—</span>;
  const tone = COMMAND_TONES[String(status).toUpperCase()] || "slate";
  return <span className={`${chip} ${TONE_CLASSES[tone]}`}>{status}</span>;
}

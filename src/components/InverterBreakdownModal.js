"use client";

import { useEffect } from "react";
import Link from "next/link";
import { X } from "lucide-react";

import StatusBadge from "@/components/StatusBadge";
import { unitStatus } from "@/components/UnitTable";

/**
 * Every inverter behind one logger, side by side — opened from the KPI cards,
 * which show the site total / average. `focus` is the card that was clicked;
 * its column is highlighted so the figure on the card can be traced to the
 * inverters that make it up.
 */

const num = (value) =>
  value === null || value === undefined || value === "" || Number.isNaN(Number(value))
    ? null
    : Number(value);

const fmt = (value, digits = 1, suffix = "") => {
  const n = num(value);
  return n === null
    ? "—"
    : `${n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}${suffix}`;
};

const kw = (watts) => (num(watts) === null ? "—" : `${(num(watts) / 1000).toFixed(2)} kW`);

const temperatureOf = (latest) => latest?.internal_temperature ?? null;

const COLUMNS = [
  { key: "power", label: "Active power", focus: "power", cell: (l) => kw(l.power) },
  { key: "today", label: "Today's yield", focus: "yield", cell: (l) => fmt(l.today_energy_kwh, 2, " kWh") },
  { key: "total", label: "Total yield", cell: (l) => fmt(l.total_energy_kwh, 1, " kWh") },
  { key: "eff", label: "Efficiency", focus: "efficiency", cell: (l) => fmt(l.efficiency, 2, " %") },
  { key: "temp", label: "Temp", focus: "temperature", cell: (l) => fmt(temperatureOf(l), 1, " °C") },
  { key: "dc", label: "DC power", cell: (l) => kw(l.total_dc_power) },
  { key: "pf", label: "PF", cell: (l) => fmt(l.power_factor, 3) },
  { key: "hz", label: "Frequency", cell: (l) => fmt(l.grid_frequency, 2, " Hz") },
];

const TITLES = {
  power: "Active power by inverter",
  yield: "Today's yield by inverter",
  efficiency: "Efficiency by inverter",
  temperature: "Temperature by inverter",
};

function lastReading(timestamp) {
  if (!timestamp) return "—";
  return new Date(timestamp).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function InverterBreakdownModal({ open, focus, units = [], summary, deviceId, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const totals = {
    power: summary?.powerW != null ? `${kw(summary.powerW)} total` : "—",
    today: summary?.todayKwh != null ? `${fmt(summary.todayKwh, 2, " kWh")} total` : "—",
    eff: summary?.efficiency != null ? `${fmt(summary.efficiency, 2, " %")} avg` : "—",
    temp: summary?.temperature != null ? `${fmt(summary.temperature, 1, " °C")} avg` : "—",
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-breakdown-title"
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
    >
      <div
        className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm"
        aria-hidden="true"
        onClick={onClose}
      />
      <div className="relative flex max-h-[85vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-(--border-solid) bg-(--surface-solid) shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-(--border-solid) px-5 py-4">
          <div>
            <h2 id="inv-breakdown-title" className="text-sm font-semibold tracking-tight text-slate-900">
              {TITLES[focus] || "All inverters"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {units.length} inverter{units.length === 1 ? "" : "s"} on this datalogger · latest reading of each
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            autoFocus
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-(--background-flat) hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-auto px-2 py-2">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="hud-label text-left">
                <th className="px-3 py-2">Inverter</th>
                <th className="px-3 py-2">Status</th>
                {COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    className={`whitespace-nowrap px-3 py-2 text-right ${
                      c.focus && c.focus === focus ? "text-orange-500" : ""
                    }`}
                  >
                    {c.label}
                  </th>
                ))}
                <th className="whitespace-nowrap px-3 py-2 text-right">Last reading</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {units.map((unit) => {
                const latest = unit.latest || {};
                return (
                  <tr key={unit.unit_id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <div className="font-semibold text-slate-900">Inverter {unit.unit_id}</div>
                      <div className="font-mono text-[11px] text-slate-400">{unit.serial_number || "—"}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={unitStatus(unit)} />
                    </td>
                    {COLUMNS.map((c) => (
                      <td
                        key={c.key}
                        className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${
                          c.focus && c.focus === focus
                            ? "bg-orange-500/5 font-semibold text-slate-900"
                            : "text-slate-600"
                        }`}
                      >
                        {c.cell(latest)}
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs text-slate-500">
                      {lastReading(latest.timestamp)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Link
                        href={`/devices/${deviceId}/unit/${unit.unit_id}`}
                        className="text-xs font-semibold text-orange-500 hover:text-orange-600"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-(--border-solid) text-xs font-semibold text-slate-900">
                <td className="px-3 py-2.5" colSpan={2}>
                  Site
                </td>
                {COLUMNS.map((c) => (
                  <td key={c.key} className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {totals[c.key] ?? ""}
                  </td>
                ))}
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
          <p className="px-3 pb-2 pt-1 text-[11px] text-slate-400">
            Site power, efficiency and temperature use inverters heard from in the last 30 minutes;
            today&apos;s yield adds every inverter that reported today.
          </p>
        </div>
      </div>
    </div>
  );
}

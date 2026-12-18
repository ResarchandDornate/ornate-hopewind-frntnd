"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, Gauge, Thermometer, X, Zap } from "lucide-react";

import StatusBadge from "@/components/StatusBadge";
import { unitStatus } from "@/components/UnitTable";
import { unitLabel } from "@/lib/format";

/**
 * Every inverter behind one logger — opened from the KPI cards, which show the
 * site total / average. Laid out as one card per inverter (not a wide table)
 * so nothing scrolls sideways and each value reads at a glance. `focus` is the
 * card that was clicked: that metric is shown big on every inverter, with its
 * share of the site total where a total makes sense.
 */

const num = (value) =>
  value === null || value === undefined || value === "" || Number.isNaN(Number(value))
    ? null
    : Number(value);

const fixed = (value, digits) =>
  num(value) === null
    ? null
    : num(value).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });

// Watts -> kW, keeping "no value" as null (null / 1000 would read as 0).
const toKw = (watts) => (num(watts) === null ? null : num(watts) / 1000);

// [value, unit] pairs so the number and its unit can be styled apart.
const METRICS = {
  power: { label: "Active power", read: (l) => [fixed(toKw(l.power), 2), "kW"], raw: (l) => num(l.power) },
  yield: { label: "Today's yield", read: (l) => [fixed(l.today_energy_kwh, 2), "kWh"], raw: (l) => num(l.today_energy_kwh) },
  efficiency: { label: "Efficiency", read: (l) => [fixed(l.efficiency, 2), "%"] },
  temperature: { label: "Temperature", read: (l) => [fixed(l.internal_temperature, 1), "°C"] },
  total: { label: "Total yield", read: (l) => [fixed(l.total_energy_kwh, 1), "kWh"] },
  dc: { label: "DC power", read: (l) => [fixed(toKw(l.total_dc_power), 2), "kW"] },
  pf: { label: "Power factor", read: (l) => [fixed(l.power_factor, 3), ""] },
  hz: { label: "Frequency", read: (l) => [fixed(l.grid_frequency, 2), "Hz"] },
};
const ORDER = ["power", "yield", "efficiency", "temperature", "total", "dc", "pf", "hz"];

const TITLES = {
  power: "Active power by inverter",
  yield: "Today's yield by inverter",
  efficiency: "Efficiency by inverter",
  temperature: "Temperature by inverter",
};

function lastReading(timestamp) {
  if (!timestamp) return "no reading yet";
  return new Date(timestamp).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Value({ pair, size = "base" }) {
  const [value, unit] = pair;
  if (value === null) return <span className="text-slate-400">—</span>;
  const big = size === "lg";
  return (
    <span className="tabular-nums">
      <span className={big ? "text-3xl font-semibold text-slate-900" : "text-base font-semibold text-slate-900"}>
        {value}
      </span>
      {unit && <span className={`ml-1 ${big ? "text-base" : "text-xs"} font-medium text-slate-500`}>{unit}</span>}
    </span>
  );
}

// A selectable tile: clicking it switches the whole modal to that metric.
function SiteTile({ icon: Icon, label, pair, note, active, onSelect }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={`relative cursor-pointer rounded-xl border px-4 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${
        active
          ? "border-orange-400 bg-orange-500/10 shadow-[0_0_0_1px_rgba(251,146,60,0.35)]"
          : "border-(--border-solid) bg-(--background-flat) hover:-translate-y-0.5 hover:border-orange-400/50 hover:bg-orange-500/5"
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute right-3 top-3 flex h-4 w-4 items-center justify-center rounded-full border transition ${
          active ? "border-orange-500 bg-orange-500 text-white" : "border-slate-400/50"
        }`}
      >
        {active && <Check className="h-3 w-3" strokeWidth={3} />}
      </span>
      <div className="flex items-center gap-1.5 pr-5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        <Icon className={`h-3.5 w-3.5 ${active ? "text-orange-500" : ""}`} />
        {label}
      </div>
      <div className="mt-1.5">
        <Value pair={pair} />
      </div>
      <div className="mt-0.5 text-[11px] text-slate-500">{note}</div>
    </button>
  );
}

function InverterCard({ unit, focus, siteTotal, deviceId }) {
  const latest = unit.latest || {};
  const focused = METRICS[focus] || METRICS.power;
  const raw = focused.raw ? focused.raw(latest) : null;
  const share = siteTotal && raw !== null && siteTotal > 0 ? Math.round((raw / siteTotal) * 100) : null;
  const rest = ORDER.filter((key) => key !== focus);

  return (
    <div className="rounded-xl border border-(--border-solid) bg-(--background-flat) p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-base font-semibold text-slate-900">{unitLabel(unit)}</div>
          <div className="font-mono text-xs text-slate-500">S/N {unit.serial_number || "—"}</div>
        </div>
        <StatusBadge status={unitStatus(unit)} />
      </div>

      <div className="mt-4 rounded-lg bg-orange-500/10 px-4 py-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-orange-500">{focused.label}</div>
        <div className="mt-1 flex items-baseline justify-between gap-2">
          <Value pair={focused.read(latest)} size="lg" />
          {share !== null && <span className="text-sm font-semibold text-slate-600">{share}% of site</span>}
        </div>
        {share !== null && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-500/20">
            <div className="h-full rounded-full bg-orange-500" style={{ width: `${Math.min(share, 100)}%` }} />
          </div>
        )}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
        {rest.map((key) => (
          <div key={key}>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{METRICS[key].label}</dt>
            <dd className="mt-0.5">
              <Value pair={METRICS[key].read(latest)} />
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 flex items-center justify-between border-t border-(--border-solid) pt-3 text-xs">
        <span className="text-slate-500">Last reading: {lastReading(latest.timestamp)}</span>
        <Link
          href={`/devices/${deviceId}/unit/${unit.unit_id}`}
          className="inline-flex items-center gap-0.5 font-semibold text-orange-500 hover:text-orange-600"
        >
          Open inverter <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}

export default function InverterBreakdownModal({ open, focus: initialFocus, units = [], summary, deviceId, onClose }) {
  // Starts on the KPI card that was clicked; the site tiles then switch it.
  const [focus, setFocus] = useState(initialFocus);
  useEffect(() => {
    if (open) setFocus(initialFocus);
  }, [open, initialFocus]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const count = (n, what) => `${what} of ${n} inverter${n === 1 ? "" : "s"}`;
  const siteTotal = focus === "power" ? summary?.powerW : focus === "yield" ? summary?.todayKwh : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-breakdown-title"
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
    >
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" aria-hidden="true" onClick={onClose} />
      <div className="relative flex max-h-[calc(90vh/var(--app-zoom,1))] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-(--border-solid) bg-(--surface-solid) shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-(--border-solid) px-6 py-4">
          <div>
            <h2 id="inv-breakdown-title" className="text-lg font-semibold tracking-tight text-slate-900">
              {TITLES[focus] || "All inverters"}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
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
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="scroll-thin overflow-y-auto px-6 py-5">
          <div className="hud-label mb-2">Site · select a metric</div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <SiteTile
              icon={Zap}
              label="Active power"
              active={focus === "power"}
              onSelect={() => setFocus("power")}
              pair={[summary?.powerW != null ? (summary.powerW / 1000).toFixed(2) : null, "kW"]}
              note={count(summary?.powerCount ?? 0, "Total")}
            />
            <SiteTile
              icon={Gauge}
              label="Today's yield"
              active={focus === "yield"}
              onSelect={() => setFocus("yield")}
              pair={[summary?.todayKwh != null ? summary.todayKwh.toFixed(2) : null, "kWh"]}
              note={count(summary?.todayCount ?? 0, "Total")}
            />
            <SiteTile
              icon={Gauge}
              label="Efficiency"
              active={focus === "efficiency"}
              onSelect={() => setFocus("efficiency")}
              pair={[summary?.efficiency != null ? summary.efficiency.toFixed(2) : null, "%"]}
              note={count(summary?.efficiencyCount ?? 0, "Average")}
            />
            <SiteTile
              icon={Thermometer}
              label="Temperature"
              active={focus === "temperature"}
              onSelect={() => setFocus("temperature")}
              pair={[summary?.temperature != null ? summary.temperature.toFixed(1) : null, "°C"]}
              note={count(summary?.temperatureCount ?? 0, "Average")}
            />
          </div>

          <div className="hud-label mb-2 mt-6">Inverters</div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {units.map((unit) => (
              <InverterCard
                key={unit.unit_id}
                unit={unit}
                focus={focus}
                siteTotal={siteTotal}
                deviceId={deviceId}
              />
            ))}
          </div>

          <p className="mt-4 text-xs text-slate-500">
            Site power, efficiency and temperature use inverters heard from in the last 30 minutes; today&apos;s
            yield adds every inverter that reported today. &quot;—&quot; means the inverter does not send that value.
          </p>
        </div>
      </div>
    </div>
  );
}

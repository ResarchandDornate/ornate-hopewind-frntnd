"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";

import CsvDateExport from "@/components/CsvDateExport";
import TrendChart from "@/components/charts/TrendChart";
import { Card, EmptyState, ErrorState, LoadingBlock } from "@/components/ui";
import { CHART_INTERVAL_MINUTES, fetchMeter } from "@/lib/devicesApi";
import { formatDateTime, formatEnergy, formatNumber, formatPower } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Energy meter (e.g. Schneider EM6400) on the datalogger's RS485 bus.
 *
 * A separate stream from the inverter (Modbus TCP): stored in its own table and
 * shown in its own section, so the meter's power is never added into the
 * site's generation figures.
 */

const PHASES = [
  { label: "R", v: "voltage_a", vl: "voltage_ab", vlLabel: "RY", i: "current_a", pf: "power_factor_a", p: "power_a", q: "reactive_power_a", s: "apparent_power_a" },
  { label: "Y", v: "voltage_b", vl: "voltage_bc", vlLabel: "YB", i: "current_b", pf: "power_factor_b", p: "power_b", q: "reactive_power_b", s: "apparent_power_b" },
  { label: "B", v: "voltage_c", vl: "voltage_ca", vlLabel: "BR", i: "current_c", pf: "power_factor_c", p: "power_c", q: "reactive_power_c", s: "apparent_power_c" },
];

const num = (value, digits, unit) =>
  value === null || value === undefined ? "—" : `${formatNumber(value, digits)}${unit ? ` ${unit}` : ""}`;
const varText = (value) =>
  value === null || value === undefined ? "—" : formatPower(value).replace(/W$/, "var");
const vaText = (value) =>
  value === null || value === undefined ? "—" : formatPower(value).replace(/W$/, "VA");
const kvah = (value) =>
  value === null || value === undefined ? "—" : `${formatNumber(value, 2)} kVAh`;

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-lg bg-(--background-flat) px-3 py-2.5">
      <p className="hud-label">{label}</p>
      <p className="mt-1 text-base font-semibold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

function MeterLatest({ meter, label }) {
  const r = meter.latest;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">
          {label}
        </p>
        <p className="text-xs text-slate-500">
          Last reading {formatDateTime(r.timestamp)}
          {r.timestamp_is_estimated ? " (logger clock not set — arrival time)" : ""}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="Active power" value={formatPower(r.power)} />
        <Stat label="Reactive power" value={varText(r.reactive_power)} />
        <Stat label="Apparent power" value={vaText(r.apparent_power)} />
        <Stat label="PF · Frequency" value={`${num(r.power_factor, 3)} · ${num(r.grid_frequency, 2, "Hz")}`} />
      </div>

      <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
        <Stat label="Energy import" value={formatEnergy(r.energy_import_kwh)} hint={`Apparent ${kvah(r.apparent_energy_import_kvah)}`} />
        <Stat label="Energy export" value={formatEnergy(r.energy_export_kwh)} hint={`Apparent ${kvah(r.apparent_energy_export_kvah)}`} />
        <Stat label="Energy net" value={formatEnergy(r.energy_net_kwh)} hint={`Apparent ${kvah(r.apparent_energy_net_kvah)}`} />
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="hud-label text-left">
              <th className="px-3 py-2">Phase</th>
              <th className="px-3 py-2 text-right">V (L-N)</th>
              <th className="px-3 py-2 text-right">V (L-L)</th>
              <th className="px-3 py-2 text-right">Current</th>
              <th className="px-3 py-2 text-right">PF</th>
              <th className="px-3 py-2 text-right">Active</th>
              <th className="px-3 py-2 text-right">Reactive</th>
              <th className="px-3 py-2 text-right">Apparent</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {PHASES.map((ph) => (
              <tr key={ph.label}>
                <td className="px-3 py-2 font-semibold text-slate-900">{ph.label}</td>
                <td className="px-3 py-2 text-right text-slate-700">{num(r[ph.v], 1, "V")}</td>
                <td className="px-3 py-2 text-right text-slate-700">
                  {num(r[ph.vl], 1, "V")} <span className="text-[11px] text-slate-400">{ph.vlLabel}</span>
                </td>
                <td className="px-3 py-2 text-right text-slate-700">{num(r[ph.i], 2, "A")}</td>
                <td className="px-3 py-2 text-right text-slate-700">{num(r[ph.pf], 3)}</td>
                <td className="px-3 py-2 text-right text-slate-700">{formatPower(r[ph.p])}</td>
                <td className="px-3 py-2 text-right text-slate-700">{varText(r[ph.q])}</td>
                <td className="px-3 py-2 text-right text-slate-700">{vaText(r[ph.s])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function MeterPanel({ deviceId, range = "24h" }) {
  const [meterId, setMeterId] = useState(null);
  const query = useQuery({
    queryKey: queryKeys.devices.meter(deviceId, range),
    queryFn: () => fetchMeter(deviceId, range, { interval: CHART_INTERVAL_MINUTES }),
    enabled: Boolean(deviceId),
    refetchInterval: 30000,
  });

  const meters = query.data?.meters ?? [];
  const active = meters.find((m) => m.meter_id === meterId) ?? meters[0];
  const series = (query.data?.results ?? []).filter((r) => !active || r.meter_id === active.meter_id);
  const meterName = (id) => {
    if (meters.length <= 1) return "Energy meter";
    const index = meters.findIndex((meter) => meter.meter_id === id);
    const suffix = index >= 0 && index < 26 ? String.fromCharCode(65 + index) : `${index + 1}`;
    return `Energy meter ${suffix}`;
  };

  async function exportCsv({ start, end }) {
    const dateParams = {
      start: `${start}T00:00:00`,
      end: `${end}T23:59:59.999999`,
      ...(active ? { meter_id: active.meter_id } : {}),
      page: 1,
      page_size: 5000,
    };
    const firstPage = await fetchMeter(deviceId, undefined, dateParams);
    const allRows = [...(firstPage.results ?? [])];
    const pageCount = Math.ceil((firstPage.count ?? allRows.length) / 5000);
    for (let nextPage = 2; nextPage <= pageCount; nextPage += 1) {
      const next = await fetchMeter(deviceId, undefined, { ...dateParams, page: nextPage });
      allRows.push(...(next.results ?? []));
    }
    if (!allRows.length) throw new Error("No meter readings were found in that date range.");

    const headers = [
      "Meter name",
      ...Object.keys(allRows[0]).filter((key) => !["id", "meter_id", "meter_serial"].includes(key)),
    ];
    const cell = (value) => {
      if (value === null || value === undefined) return "";
      const text = Array.isArray(value) ? value.join(" | ") : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const csv = [
      headers.join(","),
      ...allRows.map((row) =>
        headers.map((key) => cell(key === "Meter name" ? meterName(row.meter_id) : row[key])).join(",")
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `meter-readings-${start}-to-${end}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Card
      title="Energy meter · RS485"
      titleClassName="text-lg font-bold"
      subtitle="Runs in parallel with the inverter (Modbus TCP) · not added to generation"
      actions={
        <div className="flex items-center gap-2">
          {meters.length > 1 && (
            <select
              value={active?.meter_id ?? ""}
              onChange={(e) => setMeterId(Number(e.target.value))}
              className="rounded-lg border border-(--border-solid) bg-(--surface-solid) px-2 py-1 text-xs text-slate-700"
            >
              {meters.map((m) => (
                <option key={m.meter_id} value={m.meter_id}>{meterName(m.meter_id)}</option>
              ))}
            </select>
          )}
          <CsvDateExport onExport={exportCsv} disabled={!deviceId} />
        </div>
      }
    >
      {query.isLoading ? (
        <LoadingBlock label="Loading meter…" className="h-40" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={query.refetch} className="h-40" />
      ) : !active ? (
        <EmptyState
          icon={Gauge}
          className="h-40"
          title="No meter data yet"
          hint="Appears once the datalogger publishes MS- meter values (mnre/data or meter/data)."
        />
      ) : (
        <div className="space-y-6">
          <MeterLatest meter={active} label={meterName(active.meter_id)} />
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <p className="hud-label mb-2">Active power per phase (W)</p>
              <TrendChart
                readings={series}
                unit="W"
                digits={0}
                series={[
                  { key: "power", label: "Total" },
                  { key: "power_a", label: "R" },
                  { key: "power_b", label: "Y" },
                  { key: "power_c", label: "B" },
                ]}
                emptyHint="No meter readings in this range."
              />
            </div>
            <div>
              <p className="hud-label mb-2">Voltage L-N (V)</p>
              <TrendChart
                readings={series}
                unit="V"
                digits={1}
                series={[
                  { key: "voltage_a", label: "R-N" },
                  { key: "voltage_b", label: "Y-N" },
                  { key: "voltage_c", label: "B-N" },
                ]}
                emptyHint="No meter readings in this range."
              />
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

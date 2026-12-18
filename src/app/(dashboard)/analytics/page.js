"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, BarChart3, Cpu, Gauge } from "lucide-react";

import DeviceComparisonChart from "@/components/charts/DeviceComparisonChart";
import GenerationChart from "@/components/charts/GenerationChart";
import GenerationHeatmap from "@/components/charts/GenerationHeatmap";
import DeviceDetailPage from "../devices/[id]/page";
import KpiCard from "@/components/KpiCard";
import { useShell } from "@/components/ShellContext";
import StatusBadge from "@/components/StatusBadge";
import Topbar from "@/components/Topbar";
import {
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageBody,
  SegmentedControl,
} from "@/components/ui";
import { useComparison, useDevices, useGeneration } from "@/hooks/useDevices";
import { fetchAggregates, fetchUserSummary } from "@/lib/devicesApi";
import { computeStatus } from "@/lib/deviceStatus";
import { formatEnergy } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";

const RANGES = [
  { value: "24h", label: "24 hours" },
  { value: "3d", label: "3 days" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "1y", label: "1 year" },
];

export default function AnalyticsPage() {
  const { connected, lastMessageAt, openNav } = useShell();
  const [range, setRange] = useState("7d");
  // One selection drives the detail panel and every analytics query below.
  const [focusId, setFocusId] = useState("");

  const devicesQuery = useDevices();
  const generationQuery = useGeneration(range, focusId || undefined);
  const comparisonQuery = useComparison(range === "24h" ? "24h" : range);
  // Hourly rows are what the heatmap pivots into hour x day cells. 14 days keeps
  // the payload to a few hundred rows while still showing a weekly pattern.
  const heatmapQuery = useQuery({
    queryKey: queryKeys.aggregates({ range: "14d", page_size: 5000 }),
    queryFn: () => fetchAggregates({ range: "14d", page_size: 5000, ordering: "measurement_time" }),
    refetchInterval: 300000,
  });
  const summaryQuery = useQuery({
    queryKey: queryKeys.userSummary,
    queryFn: fetchUserSummary,
    refetchInterval: 60000,
  });

  const allSummary = summaryQuery.data;
  const selectedSummary = allSummary?.devices?.find(
    (device) => String(device.device_id) === String(focusId)
  );
  const summary = focusId
    ? selectedSummary
      ? { total_energy_kwh: selectedSummary.energy_kwh, devices: [selectedSummary] }
      : { total_energy_kwh: 0, devices: [] }
    : allSummary;
  const perDevice = summary?.devices ?? [];
  // The backend returns per-device totals unordered; biggest producer first is
  // what makes this table worth reading.
  const ranked = [...perDevice].sort((a, b) => (b.energy_kwh ?? 0) - (a.energy_kwh ?? 0));
  const best = ranked[0];
  const selectedName = (devicesQuery.data ?? []).find(
    (device) => String(device.id) === String(focusId)
  )?.name;
  const comparisonPayload = focusId
    ? {
        ...comparisonQuery.data,
        series: (comparisonQuery.data?.series ?? []).filter(
          (entry) => String(entry.device) === String(focusId)
        ),
      }
    : comparisonQuery.data;
  const heatmapRows = (heatmapQuery.data?.results ?? []).filter(
    (row) => !focusId || String(row.device) === String(focusId)
  );

  return (
    <>
      <Topbar
        section="Insights"
        title="Analytics"
        connected={connected}
        lastMessageAt={lastMessageAt}
        onMenuClick={openNav}
      />

      <PageBody>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="analytics-device" className="hud-label">
            Device
          </label>
          <select
            id="analytics-device"
            value={focusId}
            onChange={(event) => setFocusId(event.target.value)}
            className="min-w-56 rounded-lg border border-(--border-solid) bg-(--surface-solid) px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-orange-400"
          >
            <option value="">All devices</option>
            {(devicesQuery.data ?? []).map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
              </option>
            ))}
          </select>
        </div>

        {/* The full device page — inverters, meter, control, every chart and
            detail — for the picked device. */}
        {focusId && <DeviceDetailPage key={focusId} deviceId={focusId} embedded />}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 @2xl:grid-cols-3">
          <KpiCard
            label="Lifetime Energy"
            value={summary ? formatEnergy(summary.total_energy_kwh) : "—"}
            icon={ArrowUpRight}
            accent="indigo"
            loading={summaryQuery.isLoading}
          />
          <KpiCard
            label="Reporting Devices"
            value={perDevice.length || "—"}
            icon={Cpu}
            accent="blue"
            loading={summaryQuery.isLoading}
          />
          <KpiCard
            label="Top Producer"
            value={best?.name || "—"}
            icon={Gauge}
            accent="orange"
            hint={best ? formatEnergy(best.energy_kwh) : undefined}
            loading={summaryQuery.isLoading}
          />
        </div>

        <Card
          title="Generation trend"
          subtitle={
            focusId ? `Generation for ${selectedName || "selected device"}` : "Fleet-wide generation"
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl options={RANGES} value={range} onChange={setRange} size="sm" />
            </div>
          }
        >
          {generationQuery.isLoading ? (
            <LoadingBlock label="Loading trend…" />
          ) : generationQuery.isError ? (
            <ErrorState error={generationQuery.error} onRetry={generationQuery.refetch} />
          ) : (
            <GenerationChart
              points={generationQuery.data?.points ?? []}
              bucket={generationQuery.data?.bucket}
              range={range}
              height={340}
            />
          )}
        </Card>

        <Card
          title="Device comparison"
          subtitle={
            focusId
              ? `Energy for ${selectedName || "selected device"}`
              : "Energy per device over the same buckets — a line sitting low is underperforming"
          }
        >
          {comparisonQuery.isLoading ? (
            <LoadingBlock label="Loading comparison…" />
          ) : comparisonQuery.isError ? (
            <ErrorState error={comparisonQuery.error} onRetry={comparisonQuery.refetch} />
          ) : (
            <DeviceComparisonChart payload={comparisonPayload} />
          )}
        </Card>

        <Card
          title="Generation pattern"
          subtitle={`${focusId ? `${selectedName || "Selected device"} energy` : "Fleet energy"} by hour of day, last 14 days`}
        >
          {heatmapQuery.isLoading ? (
            <LoadingBlock label="Loading pattern…" />
          ) : heatmapQuery.isError ? (
            <ErrorState error={heatmapQuery.error} onRetry={heatmapQuery.refetch} />
          ) : (
            <GenerationHeatmap aggregates={heatmapRows} />
          )}
        </Card>

        <Card
          title="Energy by device"
          subtitle={
            focusId
              ? `Lifetime total for ${selectedName || "selected device"}`
              : "Lifetime totals, highest first"
          }
          bodyClassName="p-0"
        >
          {summaryQuery.isLoading ? (
            <LoadingBlock label="Loading totals…" />
          ) : summaryQuery.isError ? (
            <ErrorState error={summaryQuery.error} onRetry={summaryQuery.refetch} />
          ) : ranked.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title="No energy recorded yet"
              hint="Totals appear once devices have published readings."
            />
          ) : (
            <div className="scrollbar-thin max-h-144 overflow-x-auto overflow-y-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="sticky top-0 z-10 bg-(--surface-solid)">
                  <tr className="border-b border-slate-200 text-left">
                    {["Device", "Serial", "Status", "Energy", "Share"].map((heading) => (
                      <th
                        key={heading}
                        className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((device) => {
                    const share = summary.total_energy_kwh
                      ? (device.energy_kwh / summary.total_energy_kwh) * 100
                      : 0;
                    return (
                      <tr
                        key={device.device_id}
                        className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70"
                      >
                        <td className="px-5 py-3 font-semibold text-slate-900">{device.name}</td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500">
                          {device.serial_number}
                        </td>
                        <td className="px-5 py-3">
                          <StatusBadge
                            status={computeStatus(
                              (devicesQuery.data ?? []).find(
                                (row) => String(row.id) === String(device.device_id)
                              )
                            )}
                          />
                        </td>
                        <td className="px-5 py-3 tabular-nums text-slate-700">
                          {formatEnergy(device.energy_kwh)}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-orange-500"
                                style={{ width: `${Math.min(share, 100)}%` }}
                              />
                            </div>
                            <span className="text-xs tabular-nums text-slate-500">
                              {share.toFixed(1)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </PageBody>
    </>
  );
}

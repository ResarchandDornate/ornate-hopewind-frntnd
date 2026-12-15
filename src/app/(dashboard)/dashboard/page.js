"use client";

import { useState } from "react";
import Link from "next/link";
import { Activity, AlertTriangle, ArrowUpRight, Cpu, Leaf, Zap } from "lucide-react";

import EnergyBarChart, { EnergyBarLegend } from "@/components/charts/EnergyBarChart";
import GenerationChart from "@/components/charts/GenerationChart";
import StatusDonut from "@/components/charts/StatusDonut";
import DeviceTable from "@/components/DeviceTable";
import KpiCard from "@/components/KpiCard";
import PowerFlowTopology from "@/components/PowerFlowTopology";
import Topbar from "@/components/Topbar";
import { Card, ErrorState, LoadingBlock, PageBody, SegmentedControl } from "@/components/ui";
import { useDeviceFleet, useEnergySummary, useGeneration, useOverview } from "@/hooks/useDevices";
import { formatEnergy, formatNumber, splitPower } from "@/lib/format";
import { useShell } from "@/components/ShellContext";

const PERIODS = [
  { value: "day", label: "Daily" },
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly" },
];

const RANGES = [
  { value: "1h", label: "Last 1 hour" },
  { value: "24h", label: "Last 24h" },
  { value: "3d", label: "Last 3 days" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

export default function DashboardPage() {
  const { connected, lastMessageAt, openNav } = useShell();
  const [range, setRange] = useState("24h");
  const [period, setPeriod] = useState("day");

  const overviewQuery = useOverview();
  const generationQuery = useGeneration(range);
  const energyQuery = useEnergySummary(period);
  const { fleet, isLoading: fleetLoading } = useDeviceFleet();

  const overview = overviewQuery.data;
  const livePower = splitPower(overview?.live_power_w);
  // Counted from the same 20-minute rule as every status badge, not the
  // backend's own breakdown, so the numbers match the table below.
  const onlineCount = fleet.filter((device) => device.status === "live").length;
  const statusBreakdown = { live: onlineCount, offline: fleet.length - onlineCount };

  return (
    <>
      <Topbar
        section="Overview"
        title="Dashboard"
        connected={connected}
        lastMessageAt={lastMessageAt}
        onMenuClick={openNav}
      />

      <PageBody>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Devices Online"
            value={fleet.length ? `${onlineCount}/${fleet.length}` : "—"}
            icon={Activity}
            accent="green"
            loading={fleetLoading}
          />
          <KpiCard
            label="Live Power"
            value={livePower.value}
            unit={livePower.unit}
            icon={Zap}
            accent="orange"
            loading={overviewQuery.isLoading}
          />
          <KpiCard
            label="Today's Energy"
            value={overview ? formatEnergy(overview.today_energy_kwh) : "—"}
            icon={ArrowUpRight}
            accent="indigo"
            loading={overviewQuery.isLoading}
          />
          <KpiCard
            label="Active Faults"
            value={overview?.active_faults ?? "—"}
            icon={AlertTriangle}
            accent={overview?.active_faults ? "red" : "green"}
            loading={overviewQuery.isLoading}
          />
        </div>

        <Card
          title="Live power flow"
          subtitle="Inverters → Ornate datalogger → site bus → grid. Click any inverter or logger to open it."
        >
          {fleetLoading ? (
            <LoadingBlock label="Loading topology…" />
          ) : (
            <PowerFlowTopology fleet={fleet} />
          )}
        </Card>

        <Card
          title="Generation"
          subtitle={
            generationQuery.data?.bucket === "day"
              ? "Energy per day (kWh)"
              : range === "3d" && generationQuery.data?.bucket === "minute"
                ? "Power at reported intervals"
              : generationQuery.data?.bucket === "hour"
                ? "Fleet total power, hourly average"
                : "Fleet total power, per minute"
          }
          actions={<SegmentedControl options={RANGES} value={range} onChange={setRange} />}
        >
          {generationQuery.isLoading ? (
            <LoadingBlock label="Loading generation data…" />
          ) : generationQuery.isError ? (
            <ErrorState error={generationQuery.error} onRetry={generationQuery.refetch} />
          ) : (
            <GenerationChart
              points={generationQuery.data?.points ?? []}
              bucket={generationQuery.data?.bucket}
              range={range}
            />
          )}
        </Card>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <Card
            title="Energy production"
            subtitle={
              energyQuery.data
                ? `${formatEnergy(energyQuery.data.total_energy_kwh)} over this window`
                : "Totals by period"
            }
            className="lg:col-span-2"
            actions={<SegmentedControl options={PERIODS} value={period} onChange={setPeriod} size="sm" />}
          >
            {energyQuery.isLoading ? (
              <LoadingBlock label="Loading energy totals…" />
            ) : energyQuery.isError ? (
              <ErrorState error={energyQuery.error} onRetry={energyQuery.refetch} />
            ) : (
              <>
                <EnergyBarChart points={energyQuery.data?.points ?? []} period={period} />
                <EnergyBarLegend period={period} />
              </>
            )}
          </Card>

          <Card title="Fleet status" subtitle="Current state of every device">
            {fleetLoading ? (
              <LoadingBlock label="Loading…" className="h-56" />
            ) : (
              <StatusDonut breakdown={statusBreakdown} />
            )}
          </Card>
        </div>

        <Card
          title="Device Fleet"
          subtitle="Live status of every registered device"
          actions={
            <Link
              href="/devices"
              className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
            >
              Manage all
              <ArrowUpRight size={14} />
            </Link>
          }
        >
          <DeviceTable fleet={fleet} loading={fleetLoading} compact />
        </Card>

        {overview && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <SummaryTile
              icon={Cpu}
              label="Installed capacity"
              value={splitPower(overview.total_capacity_w).value}
              unit={splitPower(overview.total_capacity_w).unit}
            />
            <SummaryTile
              icon={ArrowUpRight}
              label="Lifetime energy"
              value={formatEnergy(overview.lifetime_energy_kwh)}
            />
            <SummaryTile
              icon={Leaf}
              label="CO₂ avoided"
              value={formatNumber(overview.co2_avoided_kg / 1000, 2)}
              unit="t"
            />
          </div>
        )}
      </PageBody>
    </>
  );
}

function SummaryTile({ icon: Icon, label, value, unit }) {
  return (
    <div className="glass glass-hover flex items-center gap-4 rounded-xl p-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100">
        <Icon size={18} className="text-slate-600" />
      </div>
      <div className="min-w-0">
        <p className="hud-label">{label}</p>
        <p className="mt-0.5 truncate text-lg font-semibold tabular-nums text-slate-900">
          {value}
          {unit ? <span className="ml-1 text-sm font-medium text-slate-500">{unit}</span> : null}
        </p>
      </div>
    </div>
  );
}

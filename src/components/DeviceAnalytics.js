"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Gauge, Thermometer, Zap } from "lucide-react";

import GenerationChart from "@/components/charts/GenerationChart";
import PowerConversionChart from "@/components/charts/PowerConversionChart";
import { StringCurrentChart } from "@/components/charts/StringCharts";
import TrendChart from "@/components/charts/TrendChart";
import KpiCard from "@/components/KpiCard";
import StatusBadge from "@/components/StatusBadge";
import { Card, ErrorState, LoadingBlock, SegmentedControl } from "@/components/ui";
import { useGeneration } from "@/hooks/useDevices";
import { fetchDevice, fetchReadings } from "@/lib/devicesApi";
import { computeStatus } from "@/lib/deviceStatus";
import { formatEnergy, formatNumber, formatTemperature, splitPower } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";

const RANGES = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

/**
 * Analytics for ONE device, shown on the analytics page above the fleet view
 * when a device is picked. Uses the same queries and charts as the device page,
 * so the numbers match it.
 */
export default function DeviceAnalytics({ deviceId, lifetimeKwh }) {
  const [range, setRange] = useState("24h");

  const deviceQuery = useQuery({
    queryKey: queryKeys.devices.detail(deviceId),
    queryFn: () => fetchDevice(deviceId),
    refetchInterval: 15000,
  });
  const readingsQuery = useQuery({
    queryKey: queryKeys.readings({ device: deviceId, range, inverter_id: "all" }),
    queryFn: () =>
      fetchReadings({ device: deviceId, range, page_size: 1000, ordering: "-timestamp" }),
    refetchInterval: 20000,
  });
  const generationQuery = useGeneration(range, deviceId);

  const raw = readingsQuery.data?.results;
  // PF (0-1) rescaled to share the efficiency axis, as on the device page.
  const readings = useMemo(
    () =>
      (raw ?? []).map((reading) => ({
        ...reading,
        pf_pct: reading.power_factor == null ? null : Number(reading.power_factor) * 100,
      })),
    [raw],
  );

  const device = deviceQuery.data;
  const latest = readings[0] ?? null;
  const power = splitPower(latest?.power);
  const usesLineVoltage = latest?.voltage_ab != null;
  const temperature =
    latest?.heatsink_temperature ?? latest?.internal_temperature ?? latest?.temperature;

  return (
    <section className="space-y-5 rounded-2xl border border-orange-500/30 p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            {device?.name || "Selected device"}
          </h2>
          {device && <StatusBadge status={computeStatus(device, latest)} />}
          {device?.serial_number && (
            <span className="readout text-xs text-slate-500">{device.serial_number}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl options={RANGES} value={range} onChange={setRange} size="sm" />
          <Link
            href={`/devices/${deviceId}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
          >
            Open device <ArrowRight size={13} />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard
          label="Active Power"
          value={power.value}
          unit={power.unit}
          icon={Zap}
          accent="orange"
        />
        <KpiCard
          label="Today's Yield"
          value={latest?.today_energy_kwh != null ? formatNumber(latest.today_energy_kwh, 2) : "—"}
          unit="kWh"
          icon={Gauge}
          accent="indigo"
        />
        <KpiCard
          label="Lifetime Energy"
          value={lifetimeKwh != null ? formatEnergy(lifetimeKwh) : "—"}
          icon={ArrowUpRight}
          accent="indigo"
        />
        <KpiCard
          label="Efficiency"
          value={latest?.efficiency != null ? formatNumber(latest.efficiency, 2) : "—"}
          unit="%"
          icon={Gauge}
          accent="blue"
          hint={
            latest?.grid_frequency != null
              ? `${formatNumber(latest.grid_frequency, 2)} Hz`
              : undefined
          }
        />
        <KpiCard
          label="Inverter Temp"
          value={formatTemperature(temperature)}
          icon={Thermometer}
          accent="green"
        />
      </div>

      <Card title="Generation" subtitle={`${device?.name || "Device"} only`}>
        {generationQuery.isLoading ? (
          <LoadingBlock label="Loading…" />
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

      {readingsQuery.isLoading ? (
        <Card>
          <LoadingBlock label="Loading readings…" />
        </Card>
      ) : readingsQuery.isError ? (
        <Card>
          <ErrorState error={readingsQuery.error} onRetry={readingsQuery.refetch} />
        </Card>
      ) : (
        <>
          <Card title="DC input vs AC output" subtitle="Conversion across the selected range">
            <PowerConversionChart readings={readings} />
          </Card>
          <Card
            title="String current"
            subtitle="One line per MPPT string — a low line is a weak string"
          >
            <StringCurrentChart readings={readings} metric="current" height={360} />
          </Card>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Card
              title={usesLineVoltage ? "Line voltage" : "Phase voltage"}
              subtitle="Volts — a spread between the three means grid imbalance"
            >
              <TrendChart
                readings={readings}
                unit="V"
                digits={1}
                series={
                  usesLineVoltage
                    ? [
                        { key: "voltage_ab", label: "Uab" },
                        { key: "voltage_bc", label: "Ubc" },
                        { key: "voltage_ca", label: "Uca" },
                      ]
                    : [
                        { key: "voltage_a", label: "Ua" },
                        { key: "voltage_b", label: "Ub" },
                        { key: "voltage_c", label: "Uc" },
                      ]
                }
                emptyHint="This device reports a single phase, or no per-phase detail."
              />
            </Card>
            <Card title="Phase current" subtitle="Amps">
              <TrendChart
                readings={readings}
                unit="A"
                digits={2}
                series={[
                  { key: "current_a", label: "Ia" },
                  { key: "current_b", label: "Ib" },
                  { key: "current_c", label: "Ic" },
                ]}
                emptyHint="This device reports a single phase, or no per-phase detail."
              />
            </Card>
            <Card
              title="Efficiency & power factor"
              subtitle="Both dimensionless ratios (%, PF x100)"
            >
              <TrendChart
                readings={readings}
                unit="%"
                digits={2}
                series={[
                  { key: "efficiency", label: "Efficiency (%)" },
                  { key: "pf_pct", label: "Power factor (x100)" },
                ]}
                emptyHint="Efficiency needs a DC reading; power factor needs a PF value."
              />
            </Card>
            <Card
              title="Grid frequency"
              subtitle="Hertz — drift outside 49.5-50.5 Hz is a grid event"
            >
              <TrendChart
                readings={readings}
                unit="Hz"
                digits={2}
                series={[{ key: "grid_frequency", label: "Frequency" }]}
              />
            </Card>
          </div>
        </>
      )}
    </section>
  );
}

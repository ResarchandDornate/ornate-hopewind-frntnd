"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Gauge, MapPin, Thermometer, Zap } from "lucide-react";

import DeviceSummaryCard from "@/components/DeviceSummaryCard";
import GenerationChart from "@/components/charts/GenerationChart";
import PowerConversionChart, { PowerConversionMultiChart } from "@/components/charts/PowerConversionChart";
import { StringCurrentChart, StringCurrentMultiChart, StringPowerBar } from "@/components/charts/StringCharts";
import TrendChart from "@/components/charts/TrendChart";
import InverterControl from "@/components/InverterControl";
import InverterBreakdownModal from "@/components/InverterBreakdownModal";
import KpiCard from "@/components/KpiCard";
import MeterPanel from "@/components/MeterPanel";
import ParameterPanels from "@/components/ParameterPanels";
import ReadingsTable from "@/components/ReadingsTable";
import UnitTable from "@/components/UnitTable";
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
import { useDeviceUnits, useEnergySummary, useSiteSummary } from "@/hooks/useDevices";
import { useGeneration } from "@/hooks/useDevices";
import { CHART_INTERVAL_MINUTES, fetchDevice, fetchInverterCommands, fetchReadings } from "@/lib/devicesApi";
import {
  computeStatus,
  generationStatus,
  statusFromUnits,
  formatFaultBitmask,
  formatLastSeen,
  hasActiveFault,
} from "@/lib/deviceStatus";
import { formatNumber, formatPower, formatTemperature, splitPower, unitLabel } from "@/lib/format";
import { formatCoordinates, formatLocation, hasCoordinates, mapsUrl } from "@/lib/location";
import { queryKeys } from "@/lib/queryKeys";

const RANGES = [
  { value: "24h", label: "1 Day" },
  { value: "3d", label: "3 Days" },
  { value: "7d", label: "1 Week" },
  { value: "30d", label: "1 Month" },
];

/**
 * Datalogger detail, and — when `unitId` is given — ONE inverter behind it.
 *
 * The same screen serves both because a single inverter's view is this view
 * with the readings scoped to its Modbus slave address. Copying the file for
 * the unit route would leave two renderers of the same telemetry free to drift
 * apart, which is how the per-phase and string panels end up disagreeing.
 *
 * `embedded` renders the same content inside another page (Analytics), for the
 * device given by `deviceId`, without the top bar or the back link.
 */
const toNum = (value) => (value === null || value === undefined || value === "" ? null : Number(value));
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

// Site-level KPIs for a logger with several inverters, from /units.
// Live values (power, efficiency, temperature) use only inverters heard from in
// the last LIVE_WINDOW_MS: one that has stopped reporting must not keep adding
// its last power. Two send intervals (15 min each), so a send arriving a few
// seconds late does not drop the total to zero.
// Today's yield adds every inverter that has reported today.
const LIVE_WINDOW_MS = 30 * 60 * 1000;
function summarizeUnits(units, indiaDate) {
  const now = Date.now();
  const online = units.filter(
    (u) => u.latest?.timestamp && now - new Date(u.latest.timestamp).getTime() <= LIVE_WINDOW_MS,
  );
  const powers = online.map((u) => toNum(u.latest.power)).filter((v) => v !== null && !Number.isNaN(v));
  const effs = online
    .map((u) => toNum(u.latest.efficiency))
    .filter((v) => v !== null && !Number.isNaN(v) && v > 0);
  const temps = online
    .map((u) => toNum(u.latest.internal_temperature))
    .filter((v) => v !== null && !Number.isNaN(v));
  const today = indiaDate.format(new Date());
  const todays = units
    .filter((u) => u.latest?.timestamp && indiaDate.format(new Date(u.latest.timestamp)) === today)
    .map((u) => toNum(u.latest.today_energy_kwh))
    .filter((v) => v !== null && !Number.isNaN(v));
  return {
    powerW: powers.reduce((a, b) => a + b, 0),
    powerCount: powers.length,
    efficiency: mean(effs),
    efficiencyCount: effs.length,
    temperature: mean(temps),
    temperatureCount: temps.length,
    todayKwh: todays.length ? todays.reduce((a, b) => a + b, 0) : null,
    todayCount: todays.length,
  };
}

/**
 * TrendChart once per inverter. On a multi-inverter logger the readings
 * interleave every unit, and one line through them zigzags between machines;
 * stacking a labelled chart per inverter keeps each trace continuous.
 */
function PerUnitTrend({ groups, height = 260, ...props }) {
  if (groups.length < 2) return <TrendChart readings={groups[0]?.rows ?? []} height={height} {...props} />;
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <div key={group.key}>
          <div className="mb-1 text-xs font-semibold text-slate-600">{group.label}</div>
          <TrendChart readings={group.rows} height={200} {...props} />
        </div>
      ))}
    </div>
  );
}

export default function DeviceDetailPage({ unitId = null, deviceId = null, embedded = false }) {
  const params = useParams();
  const id = deviceId != null ? String(deviceId) : params.id;
  const { connected, lastMessageAt, openNav } = useShell();
  // A plain function, not a component, so re-renders never remount the page.
  const frame = (children, topbarProps = {}) =>
    embedded ? (
      <div className="space-y-5">{children}</div>
    ) : (
      <>
        <Topbar
          connected={connected}
          lastMessageAt={lastMessageAt}
          onMenuClick={openNav}
          {...topbarProps}
        />
        <PageBody>{children}</PageBody>
      </>
    );
  const [range, setRange] = useState("24h");

  const deviceQuery = useQuery({
    queryKey: queryKeys.devices.detail(id),
    queryFn: () => fetchDevice(id),
    refetchInterval: 15000,
    enabled: Boolean(id),
  });

  // page_size is raised because the history table and chart both read this one
  // query; the default 100 rows covers barely four hours at a 15-minute cadence.
  // inverter_id is part of the KEY as well as the request: without it, switching
  // between two units on the same logger would serve the previous unit's cached
  // rows and silently show inverter 3's data under inverter 7's heading.
  const readingsQuery = useQuery({
    queryKey: queryKeys.readings({ device: id, range, inverter_id: unitId ?? "all" }),
    queryFn: () =>
      fetchReadings({
        device: id,
        range,
        page_size: 1000,
        ordering: "-timestamp",
        interval: CHART_INTERVAL_MINUTES,
        ...(unitId != null ? { inverter_id: unitId } : {}),
      }),
    refetchInterval: 20000,
    enabled: Boolean(id),
  });

  // On a single-inverter page the curve must be that unit's, not the whole
  // site's — otherwise "Inverter 1" would plot all eight summed together.
  // 1 Week, like 1 Month, is daily energy bars (the backend's default for 7d).
  const generationQuery = useGeneration(range, id, unitId);

  // Manual-off windows for the Generation chart: acknowledged Shutdown until
  // the next acknowledged Start (or now). Staff-only endpoint - for anyone
  // else it fails and the chart simply shows no "MF".
  const commandsQuery = useQuery({
    queryKey: [...queryKeys.devices.commands(id, unitId), "manual-off"],
    queryFn: () => fetchInverterCommands(id, unitId, 500),
    enabled: Boolean(id),
    refetchInterval: 60000,
    retry: false,
  });
  const manualOff = useMemo(() => {
    const done = (commandsQuery.data?.results ?? [])
      .filter((c) => c.status === "success" && (c.cmd === "shutdown" || c.cmd === "start"))
      .map((c) => ({ cmd: c.cmd, unit: c.unit_id, t: new Date(c.created_at).getTime() }))
      .sort((a, b) => a.t - b.t);
    const open = new Map();
    const windows = [];
    for (const c of done) {
      if (c.cmd === "shutdown") {
        if (!open.has(c.unit)) open.set(c.unit, c.t);
      } else if (open.has(c.unit)) {
        windows.push({ from: open.get(c.unit), to: c.t });
        open.delete(c.unit);
      }
    }
    open.forEach((from) => windows.push({ from, to: Infinity }));
    return windows;
  }, [commandsQuery.data]);
  const yieldQuery = useEnergySummary("day", id, unitId);

  // Only on the datalogger view. On a single inverter these would describe its
  // siblings, which is not what the page is about.
  const unitsQuery = useDeviceUnits(unitId == null ? id : null);
  const [breakdown, setBreakdown] = useState(null); // focused card, or null when closed
  const siteQuery = useSiteSummary(unitId == null ? id : null);
  const units = unitsQuery.data?.units ?? [];
  // A logger fronting exactly one inverter is the common small-site case — the
  // drill-down list would just be a single row pointing at the same telemetry
  // already on this page, so it earns its space only from two units up.
  const showUnitList = unitId == null && units.length > 1;

  const device = deviceQuery.data;
  const rawReadings = readingsQuery.data?.results ?? [];
  // PF is 0-1 and efficiency is 0-100. Rescaling PF to the same 0-100 basis is
  // what lets both share one axis honestly; a second y-scale would not.
  const readings = useMemo(
    () =>
      rawReadings.map((reading) => ({
        ...reading,
        pf_pct:
          reading.power_factor === null || reading.power_factor === undefined
            ? null
            : Number(reading.power_factor) * 100,
      })),
    [rawReadings],
  );
  const latest = readings[0] ?? null;
  // On a logger page the rows interleave every inverter behind it, so a single
  // line would zigzag between e.g. the Fronius and the SolarEdge on every
  // point. Readings-based charts get one series per inverter instead. `label`
  // is null when there is only one, so those pages render exactly as before.
  const unitGroups = useMemo(() => {
    const byUnit = new Map();
    for (const reading of readings) {
      const key = reading.inverter_id ?? 0;
      if (!byUnit.has(key)) byUnit.set(key, []);
      byUnit.get(key).push(reading);
    }
    if (unitId != null || byUnit.size < 2) return [{ key: "all", label: null, rows: readings }];
    return [...byUnit.entries()]
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([key, rows]) => ({
        key,
        rows,
        label: unitLabel(units.find((u) => String(u.unit_id) === String(key)) ?? { unit_id: key }),
      }));
  }, [readings, unitId, units]);
  const indiaDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayAggregate = (yieldQuery.data?.points ?? []).find(
    (point) => indiaDate.format(new Date(point.time)) === indiaDate.format(new Date())
  )?.energy_kwh;
  // On a logger with several inverters, `latest` is just whichever inverter
  // reported last, so the KPI cards would describe one machine as if it were
  // the site. There they total / average every inverter instead.
  const fleet = showUnitList ? summarizeUnits(units, indiaDate) : null;
  // Clicking a card opens every inverter's figures - only where the card is a
  // site total, i.e. on a logger with several inverters.
  const openBreakdown = (focus) => (fleet ? () => setBreakdown(focus) : undefined);
  const todayYield = fleet ? fleet.todayKwh : latest?.today_energy_kwh ?? todayAggregate;
  // Online = fresh data AND some generation in the last 20 min. On a logger,
  // offline once none of its inverters is online; on one inverter, from its
  // own recent readings.
  const status = !device
    ? "unknown"
    : unitId != null
      ? generationStatus(rawReadings)
      : statusFromUnits(unitsQuery.data?.unit_count, unitsQuery.data?.units_online, computeStatus(device, latest));
  // Utility three-phase inverters report line voltage (Uab/Ubc/Uca); smaller
  // devices report phase-to-neutral. Chart whichever actually arrived.
  const usesLineVoltage = latest?.voltage_ab !== null && latest?.voltage_ab !== undefined;
  const power = splitPower(fleet ? fleet.powerW : latest?.power);
  const efficiency = fleet ? fleet.efficiency : latest?.efficiency;
  const temperature = fleet
    ? fleet.temperature
    : latest?.heatsink_temperature ?? latest?.internal_temperature ?? latest?.temperature;

  if (deviceQuery.isLoading) {
    return frame(<LoadingBlock label="Loading device…" className="h-80" />, {
      section: "Devices",
      title: "Device",
    });
  }

  if (deviceQuery.isError) {
    return frame(
      <Card>
        <ErrorState error={deviceQuery.error} onRetry={deviceQuery.refetch} />
      </Card>,
      { section: "Devices", title: "Device" },
    );
  }

  // No breadcrumb or title in the top bar: the summary card names the device.
  return frame(
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {embedded ? (
          <span />
        ) : (
          <Link
            href={unitId == null ? "/devices" : `/devices/${id}`}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft size={16} />
            {unitId == null ? "Back to devices" : `Back to ${device?.name || "datalogger"}`}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {formatLocation(device).primary && (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <MapPin size={13} className="text-slate-400" />
              {formatLocation(device).full || formatLocation(device).primary}
            </span>
          )}
          <span className="text-xs text-slate-500">
            {/* Arrival time, matching the devices table — a logger with an
                  unsynced clock otherwise reads hours stale here while its
                  data lands in real time. */}
            Last seen {formatLastSeen(device?.last_heard_at || device?.last_seen)}
          </span>
          {/* A logger with a battery PCS behind it: link to the PCS screen
              rather than mixing signed charge/discharge power into this
              PV-oriented page. `pcs_units` comes from DeviceSerializer. */}
          {Number(device?.pcs_units) > 0 && (
            <Link
              href={`/pcs/${id}`}
              className="text-xs font-semibold text-orange-600 hover:text-orange-700"
            >
              PCS →
            </Link>
          )}
        </div>
      </div>

      <DeviceSummaryCard device={device} deviceId={id} unitId={unitId} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 @2xl:grid-cols-2 @4xl:grid-cols-4">
        <KpiCard
          label="Active Power"
          onClick={openBreakdown("power")}
          value={power.value}
          unit={power.unit}
          icon={Zap}
          accent="orange"
          hint={fleet ? `Total of ${fleet.powerCount} inverter${fleet.powerCount === 1 ? "" : "s"}` : undefined}
        />
        <KpiCard
          label="Today's Yield"
          onClick={openBreakdown("yield")}
          value={todayYield != null ? formatNumber(todayYield, 2) : "—"}
          unit="kWh"
          icon={Gauge}
          accent="indigo"
          loading={fleet ? unitsQuery.isLoading : latest?.today_energy_kwh == null && yieldQuery.isLoading}
          hint={fleet ? `Total of ${fleet.todayCount} inverter${fleet.todayCount === 1 ? "" : "s"}` : undefined}
        />
        <KpiCard
          label="Efficiency"
          onClick={openBreakdown("efficiency")}
          value={efficiency != null ? formatNumber(efficiency, 2) : "—"}
          unit="%"
          icon={Gauge}
          accent="blue"
          hint={
            fleet
              ? `Average of ${fleet.efficiencyCount} inverter${fleet.efficiencyCount === 1 ? "" : "s"}`
              : latest?.grid_frequency != null
                ? `${formatNumber(latest.grid_frequency, 2)} Hz`
                : undefined
          }
        />
        <KpiCard
          // "Inverter Temp", because the source depends on the model. The
          // Hopewind protocol exposes ONE temperature register (40376,
          // internal) — no heatsink sensor and no ambient one — so a card
          // hard-labelled "Heatsink" read "—" forever on this fleet while
          // the reading it wanted sat one field away. Heatsink stays first
          // in the chain for models that do report it.
          label="Inverter Temp"
          onClick={openBreakdown("temperature")}
          value={formatTemperature(temperature)}
          icon={Thermometer}
          accent={hasActiveFault(latest) ? "red" : "green"}
          hint={
            fleet
              ? `Average of ${fleet.temperatureCount} inverter${fleet.temperatureCount === 1 ? "" : "s"}`
              : latest?.device_status || undefined
          }
        />
      </div>

      <InverterBreakdownModal
        open={fleet != null && breakdown != null}
        focus={breakdown}
        units={units}
        summary={fleet}
        deviceId={id}
        onClose={() => setBreakdown(null)}
      />

      {showUnitList && (
        <Card
          title="Inverters"
          subtitle={
            siteQuery.data
              ? `${siteQuery.data.units_online} of ${siteQuery.data.unit_count} online · ` +
                `${((siteQuery.data.power ?? 0) / 1000).toFixed(1)} kW total` +
                (siteQuery.data.units_faulted ? ` · ${siteQuery.data.units_faulted} faulted` : "")
              : `${units.length} behind this datalogger`
          }
        >
          <UnitTable deviceId={id} data={unitsQuery.data} isLoading={unitsQuery.isLoading} />
        </Card>
      )}

      {/* Renders nothing for non-staff. On the logger view it lists every
            reported unit; on a unit page it controls just that one. */}
      <InverterControl deviceId={id} serial={device?.serial_number} units={units} unitId={unitId} />

      {/* The RS485 energy meter is a second, parallel stream on the same
            datalogger. It belongs to the logger, not to one inverter. */}
      {unitId == null && <MeterPanel deviceId={id} range={range} />}

      <ParameterPanels reading={latest} />

      <Card
        title="Generation"
        subtitle={
          unitId != null
            ? range === "3d" && generationQuery.data?.bucket === "minute"
              ? `Inverter ${unitId} power at reported intervals`
              : `Inverter ${unitId} only`
            : generationQuery.data?.bucket === "day"
              ? "Site total energy per day"
              : range === "3d" && generationQuery.data?.bucket === "minute"
                ? "Site total power at reported intervals"
              : generationQuery.data?.bucket === "minute"
                ? "Site total power, per minute"
                : "Site total power, hourly average"
        }
        actions={<SegmentedControl options={RANGES} value={range} onChange={setRange} size="sm" />}
      >
        {generationQuery.isLoading ? (
          <LoadingBlock label="Loading…" />
        ) : (
          <GenerationChart
            points={generationQuery.data?.points ?? []}
            bucket={generationQuery.data?.bucket}
            range={range}
            manualOff={manualOff}
          />
        )}
      </Card>

      <Card
        title="DC input vs AC output"
        subtitle={
          unitGroups.length > 1
            ? "Every inverter on one chart — conversion across the selected range"
            : "Conversion across the selected range"
        }
      >
        {readingsQuery.isLoading ? (
          <LoadingBlock label="Loading readings…" />
        ) : readingsQuery.isError ? (
          <ErrorState error={readingsQuery.error} onRetry={readingsQuery.refetch} />
        ) : unitGroups.length > 1 ? (
          <PowerConversionMultiChart groups={unitGroups} />
        ) : (
          <PowerConversionChart readings={readings} />
        )}
      </Card>

      {/* Full width, not half. These inverters carry 16 strings, and sixteen
            lines in a half-width panel compress into a band too dense to read a
            single string out of — which is the one thing this chart is for. */}
      <Card
        title="String current"
        subtitle={
          unitGroups.length > 1
            ? "One line per MPPT string of every inverter — a low line is a weak string"
            : "One line per MPPT string — a low line is a weak string"
        }
      >
        {unitGroups.length > 1 ? (
          <StringCurrentMultiChart groups={unitGroups} metric="current" height={440} />
        ) : (
          <StringCurrentChart readings={readings} metric="current" height={440} />
        )}
      </Card>

      {unitGroups.map((group) => (
        <Card
          key={`spn-${group.key}`}
          title={group.label ? `String power now · ${group.label}` : "String power now"}
          subtitle="Current output per string"
        >
          <StringPowerBar strings={group.rows[0]?.pv_strings ?? []} height={260} />
        </Card>
      ))}

      {/* Separate charts per unit rather than one chart with two y-axes:
            two arbitrary scales on one plot invent a correlation the data does
            not contain. */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 @5xl:grid-cols-2">
        <Card
          title={usesLineVoltage ? "Line voltage" : "Phase voltage"}
          subtitle="Volts — a spread between the three means grid imbalance"
        >
          <PerUnitTrend
            groups={unitGroups}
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
          <PerUnitTrend
            groups={unitGroups}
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
        <Card title="Temperature" subtitle="Degrees Celsius">
          <PerUnitTrend
            groups={unitGroups}
            unit="°C"
            digits={1}
            series={[
              { key: "heatsink_temperature", label: "Heatsink" },
              { key: "internal_temperature", label: "Internal" },
              { key: "temperature", label: "Ambient" },
            ]}
          />
        </Card>
        <Card title="Efficiency & power factor" subtitle="Both dimensionless ratios (%, PF x100)">
          <PerUnitTrend
            groups={unitGroups}
            unit="%"
            digits={2}
            series={[
              { key: "efficiency", label: "Efficiency (%)" },
              { key: "pf_pct", label: "Power factor (x100)" },
            ]}
            emptyHint="Efficiency needs a DC reading; power factor needs a PF value."
          />
        </Card>
        <Card title="Grid frequency" subtitle="Hertz — drift outside 49.5-50.5 Hz is a grid event">
          <PerUnitTrend
            groups={unitGroups}
            unit="Hz"
            digits={2}
            series={[{ key: "grid_frequency", label: "Frequency" }]}
          />
        </Card>
        <Card
          title="Insulation resistance"
          subtitle="kΩ — a falling trend indicates moisture ingress"
        >
          <PerUnitTrend
            groups={unitGroups}
            unit="kΩ"
            digits={0}
            series={[{ key: "insulation_resistance", label: "Riso" }]}
          />
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 @3xl:grid-cols-3">
        <InstallationCard device={device} />

        <Card title="Device details" className="lg:col-span-1">
          <dl className="space-y-3 text-sm">
            <Detail label="Serial number" value={device?.serial_number} mono />
            {/* The device record carries the IMEI when it is registered;
                  otherwise MNRE loggers send it in every reading's metrics. */}
            <Detail
              label="IMEI"
              value={device?.imei ?? latest?.imei ?? latest?.metrics?.IMEI ?? latest?.metrics?.imei}
              mono
            />
            <Detail label="Type" value={device?.device_type} />
            <Detail label="Model" value={device?.model} />
            <Detail label="Manufacturer" value={device?.manufacturer?.company_name} />
            <Detail label="Capacity" value="27 kW" />
            <Detail label="Firmware" value={device?.firmware_version} />
            {hasActiveFault(latest) && (
              <Detail label="Fault mask" value={formatFaultBitmask(latest.fault_bitmask)} mono />
            )}
          </dl>
        </Card>

        {/* Server-paginated, so this reaches ALL stored history rather than
              whatever the chart's query happened to fetch. */}
        <ReadingsTable deviceId={id} unitId={unitId} serialNumber={device?.serial_number} />
      </div>
    </>,
  );
}

function InstallationCard({ device }) {
  const { address, city, state, country, full } = formatLocation(device);
  const coordinates = formatCoordinates(device);
  const url = mapsUrl(device);

  return (
    <Card
      title="Installation"
      subtitle="Where this device is sited"
      actions={
        url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
          >
            Open in Maps
            <ExternalLink size={13} />
          </a>
        ) : null
      }
    >
      {full || coordinates ? (
        <dl className="space-y-3 text-sm">
          <Detail label="Address" value={address} />
          <Detail label="City" value={city} />
          <Detail label="State / Province" value={state} />
          <Detail label="Country" value={country} />
          <Detail label="Coordinates" value={coordinates} mono />
          <Detail label="Commissioned" value={device?.installation_date} />
        </dl>
      ) : (
        <EmptyState
          icon={MapPin}
          title="No location recorded"
          hint="Set the address and coordinates in Django admin, or when registering the device."
          className="h-48"
        />
      )}
      {!hasCoordinates(device) && full && (
        <p className="mt-4 text-xs text-slate-400">
          No GPS coordinates stored — the map link searches by address instead.
        </p>
      )}
    </Card>
  );
}

function Detail({ label, value, mono }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`text-right font-medium text-slate-900 ${mono ? "font-mono text-xs" : ""}`}>
        {value || "—"}
      </dd>
    </div>
  );
}

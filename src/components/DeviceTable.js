"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, ChevronRight, Cpu, Gauge, MapPin } from "lucide-react";

import StatusBadge from "@/components/StatusBadge";
import { unitStatus } from "@/components/UnitTable";
import { useDeviceUnits } from "@/hooks/useDevices";
import { fetchMeter } from "@/lib/devicesApi";
import { queryKeys } from "@/lib/queryKeys";
import { formatLocation } from "@/lib/location";
import { EmptyState, LoadingBlock } from "@/components/ui";
import { formatFaultBitmask, formatLastSeen, hasActiveFault } from "@/lib/deviceStatus";
import { formatPower, formatTemperature } from "@/lib/format";

/**
 * The fleet table, shared by the dashboard and the devices page.
 *
 * It scrolls inside its own container rather than widening the page — a table
 * this wide would otherwise force the whole layout to scroll horizontally on a
 * laptop screen.
 */
// Clock skew over this is worth telling the operator about: it means the
// reading TIMES in the charts are wrong even though the values are fine.
const CLOCK_SKEW_WARN_MS = 10 * 60 * 1000;

function LastSeenCell({ device }) {
  const heard = device.last_heard_at || device.last_seen;
  const reported = device.last_seen;

  const skewMs = heard && reported ? Math.abs(new Date(heard) - new Date(reported)) : 0;

  if (skewMs < CLOCK_SKEW_WARN_MS) {
    return <span>{formatLastSeen(heard)}</span>;
  }

  return (
    <span
      className="inline-flex items-center gap-1 text-amber-600"
      title={`Device clock is out by ${Math.round(skewMs / 60000)} min — it reported ${formatLastSeen(
        reported,
      )}. Readings are stored under arrival time.`}
    >
      {formatLastSeen(heard)}
      <AlertTriangle size={11} />
    </span>
  );
}

function DeviceLocation({ device }) {
  const { primary, secondary, full } = formatLocation(device);

  if (!primary) {
    return <span className="text-slate-400">—</span>;
  }

  return (
    <span className="flex items-start gap-1.5" title={full}>
      <MapPin size={13} className="mt-0.5 shrink-0 text-slate-400" />
      <span className="min-w-0">
        <span className="block truncate text-slate-700">{primary}</span>
        {secondary && (
          <span className="block truncate text-[11px] text-slate-400">{secondary}</span>
        )}
      </span>
    </span>
  );
}

const COLUMNS = 10;
const LINE = "border-slate-300";

/**
 * Tree connector drawn in the name cell: a vertical line running down from the
 * parent's arrow, and an elbow curving into each child. The last child gets
 * only the elbow, so the line stops there.
 */
function Branch({ last, children }) {
  return (
    <div className="relative flex min-h-12 items-center py-2 pl-9">
      {!last && <span className={`absolute top-0 bottom-0 left-[7px] border-l ${LINE}`} />}
      <span
        className={`absolute top-0 left-[7px] h-1/2 w-5 rounded-bl-lg border-b border-l ${LINE}`}
      />
      {children}
    </div>
  );
}

const muted = <span className="text-slate-400">—</span>;

/**
 * What is wired behind one datalogger, as child rows in the same columns as the
 * parent. Only mounted while expanded, so collapsed rows cost no requests.
 */
function ConnectedRows({ device }) {
  const unitsQuery = useDeviceUnits(device.id);
  // Same key as the device page's meter panel, so the cache is shared.
  const meterQuery = useQuery({
    queryKey: queryKeys.devices.meter(device.id, "24h"),
    queryFn: () => fetchMeter(device.id, "24h"),
    refetchInterval: 30000,
  });
  const units = unitsQuery.data?.units ?? [];
  const meters = meterQuery.data?.meters ?? [];
  const loading = unitsQuery.isLoading || meterQuery.isLoading;

  const children = [
    ...units.map((unit) => {
      const latest = unit.latest || {};
      const alerts = (latest.active_faults?.length ?? 0) + (latest.active_alarms?.length ?? 0);
      return {
        key: `u${unit.unit_id}`,
        href: `/devices/${device.id}/unit/${unit.unit_id}`,
        icon: Cpu,
        name: `Inverter ${unit.unit_id}`,
        kind: "Inverter",
        serial: unit.serial_number,
        status: unitStatus(unit),
        power: latest.power,
        temp: latest.internal_temperature ?? latest.temperature,
        alerts: latest.hw_fault ? "HW" : alerts ? `${alerts}` : null,
        seen: latest.timestamp,
      };
    }),
    ...meters.map((meter) => ({
      key: `m${meter.meter_id}`,
      href: `/devices/${device.id}`,
      icon: Gauge,
      name: `Energy meter ${meter.meter_id}`,
      kind: "Meter · RS485",
      serial: meter.meter_serial,
      status: null,
      power: meter.latest?.power,
      temp: null,
      alerts: null,
      seen: meter.latest?.timestamp,
    })),
  ];

  const rowClass = "bg-slate-50/50 text-slate-600 transition hover:bg-slate-100/70";

  if (loading || children.length === 0) {
    return (
      <tr className={`${rowClass} border-b border-slate-100`}>
        <td colSpan={COLUMNS} className="px-3 py-0">
          <Branch last>
            <span className="text-xs text-slate-400">
              {loading ? "Loading connected equipment…" : "No inverters or meters reported yet"}
            </span>
          </Branch>
        </td>
      </tr>
    );
  }

  return children.map((child, index) => {
    const last = index === children.length - 1;
    const Icon = child.icon;
    return (
      <tr key={child.key} className={`${rowClass} ${last ? "border-b border-slate-100" : ""}`}>
        <td className="px-3 py-0">
          <Branch last={last}>
            <Link
              href={child.href}
              className="flex min-w-0 items-center gap-2 font-medium text-slate-700 hover:text-orange-600"
            >
              <Icon size={14} className="shrink-0 text-slate-400" />
              <span className="truncate">{child.name}</span>
            </Link>
          </Branch>
        </td>
        <td className="readout px-3 text-xs text-slate-500">{child.serial || "—"}</td>
        <td className="px-3 text-xs text-slate-400">{child.kind}</td>
        <td className="px-3">{muted}</td>
        <td className="px-3">{child.status ? <StatusBadge status={child.status} /> : muted}</td>
        <td className="readout px-3 text-slate-700">{formatPower(child.power)}</td>
        <td className="readout px-3 text-slate-700">
          {child.temp == null ? muted : formatTemperature(child.temp)}
        </td>
        <td className="px-3">
          {child.alerts ? (
            <span className="readout rounded-md bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-600 ring-1 ring-red-100">
              {child.alerts}
            </span>
          ) : (
            muted
          )}
        </td>
        <td className="readout px-3 text-xs text-slate-500">
          {child.seen ? formatLastSeen(child.seen) : "—"}
        </td>
        <td className="px-3 text-right">
          <Link
            href={child.href}
            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
          >
            View
            <ArrowRight size={13} />
          </Link>
        </td>
      </tr>
    );
  });
}

export default function DeviceTable({ fleet = [], loading, compact = false }) {
  const [expanded, setExpanded] = useState(() => new Set());
  const toggle = (id) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (loading) return <LoadingBlock label="Loading devices…" />;

  if (!fleet.length) {
    return (
      <EmptyState
        icon={Cpu}
        title="No devices registered yet"
        hint="Add one in Django admin, or publish to device/<serial>/data and it will be auto-provisioned."
      />
    );
  }

  return (
    <div
      className={`scrollbar-thin -mx-5 overflow-x-auto overflow-y-auto px-5 ${
        compact ? "max-h-90" : "max-h-144"
      }`}
    >
      <table className="w-full min-w-[980px] text-sm">
        <thead className="sticky top-0 z-10 bg-(--surface-solid)">
          <tr className="border-b border-slate-200 text-left">
            {[
              "Name",
              "Serial",
              "Inverters",
              "Location",
              "Status",
              "Power",
              "Temp",
              "Faults",
              "Last seen",
              "",
            ].map((heading) => (
              <th key={heading} className="hud-label px-3 py-3 text-[11px]">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {fleet.map((device) => {
            const faulted = hasActiveFault(device.reading);
            const open = expanded.has(device.id);
            return (
              <Fragment key={device.id}>
                <tr
                  className={`transition hover:bg-slate-50/70 ${open ? "bg-slate-50/50" : "border-b border-slate-100"}`}
                >
                  <td className="px-3 py-3 font-semibold text-slate-900">
                    <button
                      type="button"
                      onClick={() => toggle(device.id)}
                      aria-expanded={open}
                      title={open ? "Hide connected equipment" : "Show connected equipment"}
                      className="inline-flex items-center gap-1.5 text-left hover:text-orange-600"
                    >
                      <ChevronRight
                        size={15}
                        className={`shrink-0 text-slate-400 transition-transform ${open ? "rotate-90 text-orange-500" : ""}`}
                      />
                      {device.name}
                    </button>
                  </td>
                  <td className="readout px-3 py-3 text-xs text-slate-500">
                    {device.serial_number}
                  </td>
                  {/* A datalogger fronts many inverters. Showing how many are
                    answering out of how many exist is the fastest read on
                    whether a site is healthy — "6 / 8" says more than any
                    single aggregate number can. */}
                  <td className="readout px-3 py-3 text-slate-700">
                    {device.unitCount == null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={
                            device.unitsOnline === device.unitCount
                              ? "font-semibold text-emerald-600"
                              : device.unitsOnline === 0
                                ? "font-semibold text-red-500"
                                : "font-semibold text-amber-600"
                          }
                        >
                          {device.unitsOnline}
                        </span>
                        <span className="text-slate-400">/ {device.unitCount}</span>
                        {device.unitsFaulted > 0 && (
                          <span
                            className="rounded bg-red-50 px-1.5 text-[10px] font-semibold text-red-600 ring-1 ring-red-100"
                            title={`${device.unitsFaulted} inverter(s) reporting a hardware fault`}
                          >
                            {device.unitsFaulted}!
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <DeviceLocation device={device} />
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={device.status} />
                  </td>
                  <td className="readout px-3 py-3 text-slate-700">{formatPower(device.power)}</td>
                  <td className="readout px-3 py-3 text-slate-700">
                    {formatTemperature(device.temperature)}
                  </td>
                  <td className="px-3 py-3">
                    {faulted ? (
                      <span className="readout rounded-md bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-600 ring-1 ring-red-100">
                        {device.hwFault ? "HW" : formatFaultBitmask(device.faultBitmask)}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="readout px-3 py-3 text-xs text-slate-500">
                    {/* Arrival time, not the timestamp the logger wrote into the
                      payload. A logger with an unsynced clock was making this
                      column read hours stale — or sit in the future — while its
                      data was landing in real time. */}
                    <LastSeenCell device={device} />
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Link
                      href={`/devices/${device.id}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
                    >
                      Open
                      <ArrowRight size={13} />
                    </Link>
                  </td>
                </tr>
                {open && <ConnectedRows device={device} />}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {compact && fleet.length > 0 && (
        <p className="px-3 pt-3 text-xs text-slate-400">
          Showing {fleet.length} device{fleet.length === 1 ? "" : "s"}.
        </p>
      )}
    </div>
  );
}

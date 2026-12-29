"use client";

import Link from "next/link";
import { BatteryCharging, ChevronRight } from "lucide-react";

import { PcsStateChip, PowerFlow } from "@/components/pcs/PcsChips";
import StatusBadge from "@/components/StatusBadge";
import { EmptyState, LoadingBlock } from "@/components/ui";
import { formatLastSeen } from "@/lib/deviceStatus";
import { formatDateTime } from "@/lib/format";
import { fmtValue, pcsConnectionStatus, pcsUnitLabel, toNumber } from "@/lib/pcsStatus";

const HEADINGS = [
  "Device",
  "Serial / ASN",
  "Status",
  "State",
  "Active power",
  "Battery V / I",
  "IGBT",
  "Faults",
  "Uplink",
  "Last reading",
  "",
];

/** Link to one unit's detail; `?pcs=` preselects it on a multi-PCS logger. */
export const pcsHref = (row) => `/pcs/${row.device_id}${row.pcs_id != null ? `?pcs=${row.pcs_id}` : ""}`;

/**
 * Fleet of PCS units, one row per (logger, pcs_id). Modelled on DeviceTable:
 * sticky hud-label header inside its own scroll box so the header stays put on
 * a long fleet.
 */
export default function PcsTable({ rows, loading, filtered = false }) {
  if (loading) return <LoadingBlock label="Loading PCS units…" />;

  if (!rows.length) {
    return filtered ? (
      <EmptyState icon={BatteryCharging} title="No PCS unit matches this search" />
    ) : (
      <EmptyState
        icon={BatteryCharging}
        title="No PCS logger has reported yet"
        hint="A PCS appears here once its datalogger publishes on ornate/<site>/<serial>/pcs/1/… (schema ornate-pcs-1). Check that the logger runs the PCS firmware and is connected to HiveMQ."
      />
    );
  }

  return (
    <div className="scrollbar-thin -mx-5 max-h-144 overflow-auto px-5">
      <table className="w-full min-w-[1100px] text-sm">
        <thead className="sticky top-0 z-10 bg-(--surface-solid)">
          <tr className="border-b border-slate-200 text-left">
            {HEADINGS.map((heading, index) => (
              <th key={heading || index} className="hud-label px-3 py-3 text-[11px]">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const values = row.latest?.values || {};
            const conn = pcsConnectionStatus(row);
            const faults = toNumber(row.faults_active);
            return (
              <tr
                key={`${row.device_id}-${row.pcs_id}`}
                className="border-b border-slate-100 transition last:border-0 hover:bg-slate-50/70"
              >
                <td className="px-3 py-3">
                  <Link href={pcsHref(row)} className="font-semibold text-slate-900 hover:text-orange-600">
                    {row.device_name || row.device_serial || `Device ${row.device_id}`}
                  </Link>
                  <p className="text-[11px] text-slate-500">{pcsUnitLabel(row)}</p>
                </td>
                <td className="px-3 py-3">
                  <p className="readout text-xs text-slate-500">{row.device_serial || "—"}</p>
                  <p className="readout text-[11px] text-slate-400">{row.asn || "—"}</p>
                </td>
                <td className="px-3 py-3">
                  <StatusBadge status={conn.status} title={conn.reason} />
                </td>
                <td className="px-3 py-3">
                  {/* Prefer the reading's own IST/STATE; the status message's
                      pcs_state fills in when no data has merged yet. */}
                  <PcsStateChip ist={values.IST} state={values.STATE ?? row.pcs_state} />
                </td>
                <td className="px-3 py-3">
                  <PowerFlow kw={values.POW} />
                </td>
                <td className="readout px-3 py-3 text-slate-700">
                  {fmtValue(values.VBAT, "V", 1)}
                  <span className="text-slate-400"> / </span>
                  {fmtValue(values.IBAT, "A", 1)}
                </td>
                <td className="readout px-3 py-3 text-slate-700">{fmtValue(values.TIGBT, "°C", 1)}</td>
                <td className="px-3 py-3">
                  {faults == null ? (
                    <span className="text-slate-400">—</span>
                  ) : faults > 0 ? (
                    <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-600">
                      {faults} active
                    </span>
                  ) : (
                    <span className="text-xs text-slate-500">None</span>
                  )}
                </td>
                <td className="px-3 py-3 text-xs text-slate-600">{row.uplink || "—"}</td>
                <td className="px-3 py-3 text-xs text-slate-500" title={formatDateTime(row.last_reading_at)}>
                  {formatLastSeen(row.last_reading_at)}
                </td>
                <td className="px-3 py-3 text-right">
                  <Link
                    href={pcsHref(row)}
                    aria-label={`Open ${pcsUnitLabel(row)} of ${row.device_name || row.device_serial}`}
                    className="inline-flex text-slate-400 hover:text-orange-600"
                  >
                    <ChevronRight size={16} />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

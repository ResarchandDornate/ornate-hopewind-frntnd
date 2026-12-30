"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

import PcsTable from "@/components/pcs/PcsTable";
import { useShell } from "@/components/ShellContext";
import Topbar from "@/components/Topbar";
import { Card, ErrorState, PageBody, SegmentedControl } from "@/components/ui";
import { usePcsFleet, usePcsFleetDevices, usePcsFleetUnitDetails } from "@/hooks/usePcs";
import {
  loggerStatusOf,
  pcsConnectionStatus,
  pcsErrorOf,
  toNumber,
  withLoggerStatus,
} from "@/lib/pcsStatus";

// "No data" is its own filter because it is its own job: the logger is up and
// the fault is on the Modbus side to the PCS, not at the logger.
const FILTERS = [
  { value: "all", label: "All" },
  { value: "live", label: "Online" },
  { value: "stale", label: "No data" },
  { value: "offline", label: "Offline" },
  { value: "fault", label: "Faulted" },
];

const isFaulted = (row) => {
  const faults = toNumber(row.faults_active);
  return (faults != null && faults > 0) || toNumber(row.latest?.values?.IST) === 2;
};

/** A clock that ticks every `ms`, so "live" ages out between polls too. */
function useNow(ms) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * Fleet of battery PCS units, read-only. Cloned from the devices list: search
 * plus a status filter over one table. Rows are units, not loggers - a logger
 * can front more than one PCS, and each one charges or discharges on its own.
 *
 * Status follows the same rule as the detail page: freshness from SERVER
 * arrival, a Last Will newer than the logger's last data is offline at once,
 * logger-wide fields of a pcs_id >= 2 row come from its logger's PCS 1, and
 * the inverter unit counts are ignored.
 */
export default function PcsFleetPage() {
  const { connected, lastMessageAt, openNav } = useShell();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const now = useNow(15000);

  const query = usePcsFleet();

  const loggerIds = useMemo(
    () => [...new Set((query.data?.results ?? []).map((row) => row.device_id))].sort((a, b) => a - b),
    [query.data]
  );
  const devices = usePcsFleetDevices(loggerIds);

  const base = useMemo(
    () =>
      withLoggerStatus(query.data?.results ?? []).map((row) => ({
        row,
        conn: pcsConnectionStatus(row, { device: devices.get(String(row.device_id)), now }),
      })),
    [query.data, devices, now]
  );

  // pcs_error is not in the fleet row: fetch the unit detail only for the
  // loggers where it matters (not live, or PCS link not ONLINE), unless a
  // newer backend already put it in the row.
  const errorIds = useMemo(
    () =>
      [
        ...new Set(
          base
            .filter(
              ({ row, conn }) =>
                !("pcs_error" in row) &&
                (conn.status !== "live" || (row.pcs_link && String(row.pcs_link).toUpperCase() !== "ONLINE"))
            )
            .map(({ row }) => row.device_id)
        ),
      ].sort((a, b) => a - b),
    [base]
  );
  const details = usePcsFleetUnitDetails(errorIds);

  const rows = useMemo(
    () =>
      base.map(({ row, conn }) => {
        const units = details.get(String(row.device_id))?.units ?? [];
        const status = loggerStatusOf(units, units.find((unit) => unit.pcs_id === row.pcs_id)).status;
        const error = row.pcs_error ? String(row.pcs_error) : pcsErrorOf(status);
        return { ...row, conn, error };
      }),
    [base, details]
  );

  const counts = useMemo(() => {
    // Same rule as the filters (row.conn.status === value): "unknown" (no
    // status or reading yet) is counted on its own, not as offline, so the
    // "N offline" figure matches what the Offline filter lists.
    const c = { live: 0, stale: 0, offline: 0, unknown: 0, fault: 0 };
    for (const row of rows) {
      const status = row.conn.status;
      if (status === "live" || status === "stale" || status === "offline") c[status] += 1;
      else c.unknown += 1;
      if (isFaulted(row)) c.fault += 1;
    }
    return c;
  }, [rows]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === "fault") {
        if (!isFaulted(row)) return false;
      } else if (filter !== "all" && row.conn.status !== filter) {
        return false;
      }
      if (!needle) return true;
      return [row.device_name, row.device_serial, row.asn, row.name, row.site]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle));
    });
  }, [rows, filter, search]);

  const summary = query.data
    ? `${counts.live} online · ${counts.stale} no data · ${counts.offline} offline${
        counts.unknown ? ` · ${counts.unknown} awaiting first status` : ""
      }${
        counts.fault ? ` · ${counts.fault} faulted` : ""
      } · ${visible.length} of ${rows.length} shown · read-only monitoring`
    : "Read-only monitoring";

  return (
    <>
      <Topbar
        section="Fleet"
        title="PCS"
        connected={connected}
        lastMessageAt={lastMessageAt}
        onMenuClick={openNav}
      />

      <PageBody>
        <Card
          title="Battery PCS units"
          subtitle={summary}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 rounded-lg border border-(--border-solid) bg-(--surface-solid) px-3 py-1.5">
                <Search size={15} className="text-slate-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search name, serial, ASN…"
                  className="w-48 bg-transparent text-sm outline-none"
                />
              </div>
              <SegmentedControl options={FILTERS} value={filter} onChange={setFilter} size="sm" />
            </div>
          }
        >
          {query.isError ? (
            <ErrorState error={query.error} onRetry={query.refetch} />
          ) : (
            <PcsTable
              rows={visible}
              loading={query.isLoading}
              filtered={rows.length > 0}
            />
          )}
        </Card>
      </PageBody>
    </>
  );
}

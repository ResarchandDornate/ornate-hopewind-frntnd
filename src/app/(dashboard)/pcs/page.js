"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";

import PcsTable from "@/components/pcs/PcsTable";
import { useShell } from "@/components/ShellContext";
import Topbar from "@/components/Topbar";
import { Card, ErrorState, PageBody, SegmentedControl } from "@/components/ui";
import { usePcsFleet } from "@/hooks/usePcs";
import { pcsConnectionStatus, toNumber } from "@/lib/pcsStatus";

// "No data" is its own filter because it is its own job: the logger is up and
// the fault is on the Modbus side to the PCS, not at the logger.
const FILTERS = [
  { value: "all", label: "All" },
  { value: "live", label: "Online" },
  { value: "stale", label: "No data" },
  { value: "offline", label: "Offline" },
  { value: "fault", label: "Faulted" },
];

/**
 * Fleet of battery PCS units, read-only. Cloned from the devices list: search
 * plus a status filter over one table. Rows are units, not loggers - a logger
 * can front more than one PCS, and each one charges or discharges on its own.
 */
export default function PcsFleetPage() {
  const { connected, lastMessageAt, openNav } = useShell();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");

  const query = usePcsFleet();
  const rows = useMemo(() => query.data?.results ?? [], [query.data]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === "fault") {
        const faults = toNumber(row.faults_active);
        const ist = toNumber(row.latest?.values?.IST);
        if (!((faults != null && faults > 0) || ist === 2)) return false;
      } else if (filter !== "all" && pcsConnectionStatus(row).status !== filter) {
        return false;
      }
      if (!needle) return true;
      return [row.device_name, row.device_serial, row.asn, row.name, row.site]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle));
    });
  }, [rows, filter, search]);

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
          subtitle={`${visible.length} of ${rows.length} shown · read-only monitoring`}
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

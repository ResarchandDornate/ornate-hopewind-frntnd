"use client";

import { Lock, TerminalSquare } from "lucide-react";

import { CommandStatusChip } from "@/components/pcs/PcsChips";
import { Card, EmptyState, ErrorState, LoadingBlock } from "@/components/ui";
import { usePcsCommands } from "@/hooks/usePcs";
import { formatDateTime, formatNumber } from "@/lib/format";

const valuesText = (values) => {
  if (!values || typeof values !== "object") return "—";
  const entries = Object.entries(values).filter(([, value]) => value !== null && value !== undefined);
  if (!entries.length) return "—";
  return entries.map(([key, value]) => `${key} ${typeof value === "number" ? formatNumber(value, 2) : value}`).join(" · ");
};

/**
 * History of command RESPONSES the logger published on pcs/<n>/cmd/response
 * - for example when someone operated the PCS from the logger's local panel.
 * Read-only by design: a PCS moves real power, and commands are only sent with
 * the hardware engineer on site, so this round has no buttons at all.
 */
export default function PcsCommandsPanel({ deviceId, pcsId }) {
  const query = usePcsCommands(deviceId, pcsId);
  const rows = query.data?.results ?? [];

  return (
    <Card
      title="Command responses"
      subtitle="Every step the logger reported · a command is done only at COMPLETED"
      actions={
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
          <Lock size={12} aria-hidden="true" />
          Control from the portal is not enabled
        </span>
      }
      bodyClassName="p-0"
    >
      {query.isLoading ? (
        <LoadingBlock label="Loading commands…" className="h-40" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={query.refetch} className="h-40" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={TerminalSquare}
          title="No command responses logged"
          hint="Responses appear when the PCS is operated, e.g. from the logger's local panel."
          className="h-40"
        />
      ) : (
        <div className="scrollbar-thin max-h-[28rem] overflow-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="sticky top-0 bg-(--surface-solid)">
              <tr className="border-b border-slate-200 text-left">
                {["When", "Command", "Source", "Status", "Stage", "Message", "Duration", "Values", "Id"].map((heading) => (
                  <th
                    key={heading}
                    className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr
                  key={`${row.msgid}-${row.status}-${row.timestamp}-${index}`}
                  className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70"
                >
                  <td className="px-4 py-2.5 text-xs text-slate-500">{formatDateTime(row.timestamp)}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold text-slate-900">{row.cmd || "—"}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">{row.cmd_source || "—"}</td>
                  <td className="px-4 py-2.5"><CommandStatusChip status={row.status} /></td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">{row.stage || "—"}</td>
                  <td className="max-w-[22rem] px-4 py-2.5 text-xs text-slate-700">{row.text || "—"}</td>
                  <td className="readout px-4 py-2.5 text-xs text-slate-500">
                    {row.duration_ms == null ? "—" : `${formatNumber(row.duration_ms / 1000, 1)} s`}
                  </td>
                  <td className="readout px-4 py-2.5 text-xs text-slate-500">{valuesText(row.values)}</td>
                  <td className="readout px-4 py-2.5 text-[11px] text-slate-400">{row.msgid || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

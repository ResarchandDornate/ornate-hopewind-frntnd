"use client";

import { useMemo } from "react";
import { OctagonAlert, ShieldCheck } from "lucide-react";

import { ResetChip } from "@/components/pcs/PcsChips";
import { Card, EmptyState, ErrorState, LoadingBlock } from "@/components/ui";
import { usePcsFaults } from "@/hooks/usePcs";
import { formatDateTime } from "@/lib/format";
import {
  FAULT_WORDS,
  activeFaults,
  formatHexWord,
  isManufacturerFault,
  resetClassInfo,
  toNumber,
} from "@/lib/pcsStatus";

/**
 * `since` / `first_seen` arrive as the logger's local "YYYY-MM-DD HH:MM:SS"
 * text, while `timestamp` is ISO. Show the text as sent rather than parsing it
 * as browser-local time and silently shifting it.
 */
const localText = (value) => (value ? String(value) : "—");

function ActiveFault({ fault }) {
  const manufacturer = isManufacturerFault(fault.reset);
  const todo = fault.what_to_do || resetClassInfo(fault.reset).hint;
  return (
    <li
      className={`rounded-lg border px-3 py-2.5 text-sm ${
        manufacturer ? "border-red-300 bg-red-50 ring-1 ring-red-200" : "border-amber-100 bg-amber-50/60"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="readout text-xs font-semibold text-slate-500">{fault.code}</span>
        <span className="font-semibold text-slate-900">{fault.name || `Unknown fault ${fault.code}`}</span>
        <ResetChip reset={fault.reset} />
        {fault.fromWordsOnly && (
          // Decoded from FW1..FW8 because the logger's 960-byte message had
          // no room to list it.
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
            from fault word
          </span>
        )}
        {manufacturer && (
          // A fixed dark red, NOT bg-red-600: globals.css remaps --color-red-600
          // to light pink (#fca5a5) under .dark and leaves text-white alone,
          // which made this - the most safety-critical label on the page -
          // white on pink (~1.9:1). #b91c1c with white is ~6.5:1 in both themes.
          <span className="inline-flex items-center gap-1 rounded bg-[#b91c1c] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
            <OctagonAlert size={12} aria-hidden="true" />
            Do not reset
          </span>
        )}
      </div>
      <p className={`mt-1 text-xs ${manufacturer ? "font-semibold text-red-700" : "text-slate-600"}`}>
        {todo}
      </p>
      <p className="mt-1 text-[11px] text-slate-400">
        {fault.since ? `Since ${localText(fault.since)}` : "Not listed in the message"}
        {fault.group ? ` · ${fault.group}` : ""}
        {fault.register ? ` · ${fault.register}${fault.bit != null ? ` bit ${fault.bit}` : ""}` : ""}
      </p>
    </li>
  );
}

/**
 * Faults of one PCS: the retained fault state (what is active now - the
 * message's list merged with EVERY set bit of FW1..FW8 decoded through the
 * fault table, so faults that did not fit the 960-byte message still get a
 * name - plus the raw words for checking the decoding) and the raised/cleared
 * event history. Read-only - there is no reset button, and MANUFACTURER faults say
 * "do not reset" in the row itself, not only in a tooltip.
 */
export default function PcsFaultsPanel({ deviceId, pcsId }) {
  const query = usePcsFaults(deviceId, pcsId);
  const state = query.data?.fault_state ?? null;
  const events = query.data?.events ?? [];
  const words = useMemo(() => (Array.isArray(state?.fw) ? state.fw : []), [state]);
  const active = useMemo(() => activeFaults(state?.active, words), [state, words]);
  const notShown = toNumber(state?.not_shown) ?? 0;

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
      <Card
        className="xl:col-span-2"
        title={state ? `Active faults (${active.length})` : "Active faults"}
        subtitle={state ? `Fault message of ${formatDateTime(state.timestamp || state.updated_at)}` : "From the retained fault message"}
      >
        {query.isLoading ? (
          <LoadingBlock label="Loading faults…" className="h-40" />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={query.refetch} className="h-40" />
        ) : (
          <div className="space-y-4">
            {active.length === 0 ? (
              <EmptyState
                icon={ShieldCheck}
                title={state ? "No active faults" : "No fault message received yet"}
                hint={state ? "All eight fault words read zero." : undefined}
                className="h-32"
              />
            ) : (
              <ul className="space-y-2">
                {active.map((fault, index) => (
                  <ActiveFault key={`${fault.code}-${index}`} fault={fault} />
                ))}
              </ul>
            )}
            {notShown > 0 && (
              // The logger caps a message at 960 bytes and drops the faults
              // that do not fit; the words below still carry every bit.
              <p className="text-xs font-semibold text-amber-700">
                {notShown} active fault(s) did not fit in the logger&apos;s message; they are
                decoded above from the fault words.
              </p>
            )}
            <div>
              <p className="hud-label mb-2">Fault words</p>
              <div className="grid grid-cols-4 gap-2">
                {FAULT_WORDS.map((word, index) => {
                  const value = toNumber(words[index]);
                  return (
                    <div
                      key={word.label}
                      className={`rounded-lg px-2.5 py-2 ${value ? "bg-red-50 ring-1 ring-red-100" : "bg-(--background-flat)"}`}
                      title={`${word.label} = register ${word.register} · ${word.group}`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        {word.label} <span className="font-normal text-slate-400">{word.register}</span>
                      </p>
                      <p className={`readout text-sm font-semibold ${value ? "text-red-600" : value === 0 ? "text-slate-700" : "text-slate-400"}`}>
                        {formatHexWord(words[index])}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Card>

      <Card
        className="xl:col-span-3"
        title="Fault history"
        subtitle={`${events.length} event(s) · newest first`}
        bodyClassName="p-0"
      >
        {query.isLoading ? (
          <LoadingBlock label="Loading history…" className="h-40" />
        ) : events.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No fault events recorded" className="h-40" />
        ) : (
          <div className="scrollbar-thin max-h-[28rem] overflow-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="sticky top-0 bg-(--surface-solid)">
                <tr className="border-b border-slate-200 text-left">
                  {["When", "Event", "Code", "Fault", "Reset", "First seen", "Cleared"].map((heading) => (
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
                {events.map((event, index) => {
                  const raised = event.event === "FAULT_RAISED";
                  return (
                    <tr
                      key={`${event.code}-${event.event}-${event.timestamp}-${index}`}
                      className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70"
                    >
                      <td className="px-4 py-2.5 text-xs text-slate-500">{formatDateTime(event.timestamp)}</td>
                      <td className="px-4 py-2.5 text-xs">
                        <span
                          className={`rounded px-2 py-0.5 font-semibold ${
                            raised ? "bg-red-50 text-red-600" : "bg-green-50 text-green-700"
                          }`}
                        >
                          {raised ? "Raised" : event.event === "FAULT_CLEARED" ? "Cleared" : event.event || "—"}
                        </span>
                      </td>
                      <td className="readout px-4 py-2.5 text-xs text-slate-500">{event.code || "—"}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-800" title={event.what_to_do || undefined}>
                        {event.name || `Unknown fault ${event.code}`}
                        {event.word && <span className="block text-[11px] text-slate-400">{event.word}</span>}
                      </td>
                      <td className="px-4 py-2.5">{event.reset ? <ResetChip reset={event.reset} /> : "—"}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{localText(event.first_seen)}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{localText(event.cleared)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

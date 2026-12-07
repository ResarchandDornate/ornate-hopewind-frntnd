"use client";

import { useState } from "react";
import { Download } from "lucide-react";

function localDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultDates(days = 2) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - days + 1);
  return { start: localDate(start), end: localDate(end) };
}

export default function CsvDateExport({ onExport, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [dates, setDates] = useState(() => defaultDates());
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  function choosePreset(days) {
    setDates(defaultDates(days));
    setError("");
  }

  async function download() {
    if (!dates.start || !dates.end || dates.start > dates.end) {
      setError("Choose a valid start and end date.");
      return;
    }
    setError("");
    setExporting(true);
    try {
      await onExport(dates);
      setOpen(false);
    } catch (exportError) {
      setError(exportError?.message || "Could not prepare the CSV file.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled || exporting}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg border border-(--border-solid) bg-(--surface-solid) px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:border-orange-400 hover:text-orange-600 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Download size={13} />
        {exporting ? "Preparing…" : "CSV"}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-xl border border-(--border-solid) bg-(--surface-solid) p-4 shadow-xl">
          <p className="text-sm font-semibold text-slate-900">Choose date range</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[2, 7, 10].map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => choosePreset(days)}
                className="rounded-md border border-(--border-solid) px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-orange-400 hover:text-orange-600"
              >
                Last {days} days
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-500">
              From
              <input
                type="date"
                value={dates.start}
                max={dates.end || undefined}
                onChange={(event) => setDates((current) => ({ ...current, start: event.target.value }))}
                className="mt-1 w-full rounded-md border border-(--border-solid) bg-(--background-flat) px-2 py-1.5 text-xs text-slate-800"
              />
            </label>
            <label className="text-xs text-slate-500">
              To
              <input
                type="date"
                value={dates.end}
                min={dates.start || undefined}
                max={localDate(new Date())}
                onChange={(event) => setDates((current) => ({ ...current, end: event.target.value }))}
                className="mt-1 w-full rounded-md border border-(--border-solid) bg-(--background-flat) px-2 py-1.5 text-xs text-slate-800"
              />
            </label>
          </div>
          {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={download}
              disabled={exporting}
              className="rounded-md bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
            >
              {exporting ? "Preparing…" : "Download CSV"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

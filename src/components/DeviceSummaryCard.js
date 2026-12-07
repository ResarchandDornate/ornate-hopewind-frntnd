"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Router } from "lucide-react";

import { useDeviceUnits } from "@/hooks/useDevices";
import { fetchMeter } from "@/lib/devicesApi";
import { formatDateTime } from "@/lib/format";
import { formatLastSeen } from "@/lib/deviceStatus";
import { queryKeys } from "@/lib/queryKeys";

// No data for this long and the device counts as down.
const NO_DATA_MS = 20 * 60 * 1000;

const LIGHTS = {
  online: {
    color: "#22c55e",
    title: "Online",
    detail: "Data is arriving from this device.",
    legend: "Online",
  },
  offline: {
    color: "#ef4444",
    title: "No data",
    detail: "No data has arrived from this device for 20 minutes or more.",
    legend: "No data for 20+ min",
  },
};

function Bulb({ color, blink = false, size = 16 }) {
  return (
    <span
      className={`block shrink-0 rounded-full ${blink ? "led-blink" : ""}`}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 35% 30%, #ffffff 0 14%, ${color} 50%)`,
        boxShadow: blink
          ? `0 0 4px 1px ${color}, 0 0 10px 3px ${color}99`
          : `0 0 6px 2px ${color}99`,
      }}
    />
  );
}

/**
 * One blinking LED: green while data arrives, red once nothing has arrived for
 * 20 minutes. Click it for a popup explaining the state.
 */
export function StatusLights({ lastSeen }) {
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  // Re-check every 30 s so the light turns red without waiting for a refetch.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (
        event.type === "keydown" ? event.key === "Escape" : !ref.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const seenAt = lastSeen ? new Date(lastSeen).getTime() : NaN;
  const stale = !Number.isFinite(seenAt) || now - seenAt >= NO_DATA_MS;
  const state = stale ? "offline" : "online";
  const light = LIGHTS[state];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={`Status: ${light.title}`}
        className="relative flex h-8 w-8 items-center justify-center rounded-full border transition hover:scale-105"
        style={{ borderColor: `${light.color}aa`, background: `${light.color}22` }}
      >
        {/* Expanding ring, so the light catches the eye from across the page. */}
        <span
          className="led-ring absolute inset-0 rounded-full border"
          style={{ borderColor: light.color }}
        />
        <Bulb color={light.color} blink size={12} />
      </button>

      {open && (
        <div
          role="dialog"
          className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-(--border-solid) bg-(--surface-solid) p-4 shadow-xl"
        >
          <div className="flex items-center gap-2">
            <Bulb color={light.color} size={12} />
            <p className="text-sm font-semibold text-slate-900">{light.title}</p>
          </div>
          <p className="mt-2 text-xs text-slate-500">{light.detail}</p>
          <p className="mt-3 text-xs text-slate-500">
            Last data:{" "}
            <span className="font-semibold text-slate-800">
              {Number.isFinite(seenAt)
                ? `${formatLastSeen(lastSeen)} · ${formatDateTime(lastSeen)}`
                : "never"}
            </span>
          </p>
          <div className="mt-3 space-y-1.5 border-t border-(--border-solid) pt-3">
            {Object.entries(LIGHTS).map(([key, item]) => (
              <div key={key} className="flex items-center gap-2 text-[11px] text-slate-500">
                <Bulb color={item.color} size={10} />
                {item.legend}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Count({ label, value, hint }) {
  return (
    <div className="rounded-lg bg-(--background-flat) px-4 py-2.5">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-slate-900">
        {value}
        {hint && <span className="ml-1.5 text-xs font-medium text-slate-500">{hint}</span>}
      </p>
    </div>
  );
}

/** Device name, how much equipment is connected to it, and its status light. */
export default function DeviceSummaryCard({ device, deviceId, unitId }) {
  const unitsQuery = useDeviceUnits(deviceId);
  // Same key as the meter panel, so this shares its request.
  const meterQuery = useQuery({
    queryKey: queryKeys.devices.meter(deviceId, "24h"),
    queryFn: () => fetchMeter(deviceId, "24h"),
    enabled: Boolean(deviceId),
    refetchInterval: 30000,
  });
  const units = unitsQuery.data?.units ?? [];
  const online = units.filter((unit) => unit.is_online).length;
  const meters = meterQuery.data?.meters ?? [];

  return (
    <section className="glass rounded-xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-orange-50">
            <Router size={22} className="text-orange-600" />
          </span>
          <div className="min-w-0">
            <p className="hud-label">{unitId == null ? "Datalogger" : `Inverter ${unitId} on`}</p>
            <h2 className="truncate text-xl font-semibold text-slate-900">
              {device?.name || "Device"}
            </h2>
            {device?.serial_number && (
              <p className="readout text-xs text-slate-500">{device.serial_number}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StatusLights lastSeen={device?.last_heard_at || device?.last_seen} />
          <Count
            label="Connected inverters"
            value={unitsQuery.isLoading ? "…" : units.length}
            hint={units.length ? `${online} online` : undefined}
          />
          <Count
            label="Connected energy meters"
            value={meterQuery.isLoading ? "…" : meters.length}
          />
        </div>
      </div>
    </section>
  );
}

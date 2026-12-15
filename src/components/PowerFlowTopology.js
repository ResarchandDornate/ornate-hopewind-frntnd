"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueries } from "@tanstack/react-query";

import { fetchDeviceUnits } from "@/lib/devicesApi";
import { OFFLINE_AFTER_MS } from "@/lib/deviceStatus";
import { formatPower, unitLabel } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Live single-line view of the whole fleet: every inverter -> its datalogger
 * -> the site AC bus -> the grid. A link animates only while power is really
 * flowing through it; an offline inverter's link goes grey and dashed, and an
 * online one at 0 W (night, standby) stays solid but still.
 *
 * Built from the same /units responses the device page polls (shared query
 * keys, so no extra load when both are open) and the same 20-minute online
 * rule as every status badge.
 */

const W = 1000;
const ROW = 46;
const GROUP_GAP = 26;
const TOP = 30;
const INV_X = 16;
const INV_W = 220;
const INV_H = 34;
const HUB_X = 420;
const HUB_W = 156;
const HUB_H = 58;
const BUS_X = 660;
const BUS_W = 150;
const BUS_H = 76;
const GRID_X = 892;

const SOLAR = "#f59e0b";
const EXPORT = "#22c55e";
const IDLE = "#475569";

function isFresh(ts, now) {
  const t = ts ? new Date(ts).getTime() : NaN;
  return Number.isFinite(t) && now - t < OFFLINE_AFTER_MS;
}

function buildModel(fleet, unitsById, now) {
  const groups = fleet.map((device) => {
    const units = (unitsById[device.id]?.units ?? []).map((u) => {
      const online = typeof u.is_online === "boolean" ? u.is_online : isFresh(u.latest?.timestamp, now);
      const power = online ? Math.max(0, Number(u.latest?.power) || 0) : 0;
      return {
        id: u.unit_id,
        label: unitLabel(u),
        serial: u.serial_number,
        ratedW: u.rated_kw ? Number(u.rated_kw) * 1000 : null,
        online,
        power,
        faulted: Boolean(online && (u.latest?.hw_fault || u.latest?.active_faults?.length)),
      };
    });
    const online = units.length ? units.some((u) => u.online) : device.status === "live";
    return {
      id: device.id,
      name: device.name || device.serial_number,
      serial: device.serial_number,
      online,
      units,
      power: units.reduce((s, u) => s + u.power, 0),
    };
  });

  // Layout: each logger's inverters stacked, hub centred on its group.
  let y = TOP;
  for (const g of groups) {
    const rows = Math.max(g.units.length, 1);
    g.units.forEach((u, i) => {
      u.y = y + i * ROW + ROW / 2;
    });
    g.y = y + (rows * ROW) / 2;
    y += rows * ROW + GROUP_GAP;
  }
  const height = Math.max(y - GROUP_GAP + TOP, 260);
  const total = groups.reduce((s, g) => s + g.power, 0);
  const maxUnit = Math.max(1, ...groups.flatMap((g) => g.units.map((u) => u.power)));
  const maxGroup = Math.max(1, ...groups.map((g) => g.power));
  return { groups, height, busY: height / 2, total, maxUnit, maxGroup };
}

function curve(x1, y1, x2, y2) {
  const dx = (x2 - x1) * 0.5;
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

/** One link. Flow speed and thickness follow its share of the peak. */
function FlowLink({ d, power, peak, online, color }) {
  const flowing = online && power > 0;
  const frac = flowing ? Math.min(1, power / peak) : 0;
  const width = flowing ? 1.6 + 3.4 * frac : 1.4;
  const dur = `${(4.2 - 2.8 * frac).toFixed(2)}s`;
  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke={online ? color : IDLE}
        strokeOpacity={flowing ? 0.18 : online ? 0.45 : 0.6}
        strokeWidth={flowing ? width + 6 : width}
        strokeDasharray={online ? undefined : "4 6"}
        strokeLinecap="round"
      />
      {flowing && (
        <>
          <path
            d={d}
            fill="none"
            stroke={color}
            strokeWidth={width}
            strokeLinecap="round"
            strokeDasharray="10 14"
            className="pf-dash"
            style={{ animationDuration: dur }}
            filter="url(#pf-glow)"
          />
          {[0, 1, 2].map((i) => (
            <circle key={i} r={2.2 + 1.8 * frac} fill="#fff" className="pf-particle" filter="url(#pf-glow)">
              <animateMotion dur={dur} repeatCount="indefinite" path={d} begin={`-${(i * parseFloat(dur)) / 3}s`} />
            </circle>
          ))}
        </>
      )}
    </g>
  );
}

/** Box with a darker offset "side" so it reads as a raised block. */
function Block({ x, y, w, h, color, glow, children, onClick, label }) {
  return (
    <g
      transform={`translate(${x},${y - h / 2})`}
      onClick={onClick}
      style={onClick ? { cursor: "pointer" } : undefined}
      role={onClick ? "link" : undefined}
      aria-label={label}
      className={onClick ? "pf-node" : undefined}
    >
      <rect x={5} y={6} width={w} height={h} rx={9} fill="#020617" opacity={0.75} />
      <rect
        width={w}
        height={h}
        rx={9}
        fill="url(#pf-block)"
        stroke={color}
        strokeOpacity={glow ? 0.9 : 0.45}
        strokeWidth={glow ? 1.6 : 1}
        filter={glow ? "url(#pf-soft)" : undefined}
      />
      {children}
    </g>
  );
}

function StatusDot({ cx, cy, online, faulted }) {
  const fill = faulted ? "#ef4444" : online ? "#22c55e" : "#64748b";
  return (
    <g>
      {online && !faulted && <circle cx={cx} cy={cy} r={6} fill={fill} opacity={0.35} className="pf-pulse" />}
      <circle cx={cx} cy={cy} r={3.5} fill={fill} />
    </g>
  );
}

function GridTower({ x, y, active }) {
  const c = active ? EXPORT : "#94a3b8";
  return (
    <g transform={`translate(${x},${y})`}>
      {active && <circle r={58} fill={EXPORT} opacity={0.08} className="pf-pulse" />}
      <ellipse cx={0} cy={50} rx={46} ry={9} fill="#020617" opacity={0.6} />
      <g stroke={c} strokeWidth={2} fill="none" strokeLinejoin="round" filter={active ? "url(#pf-glow)" : undefined}>
        <path d="M-22,48 L-6,-40 L6,-40 L22,48" />
        <path d="M-34,-24 L34,-24 M-26,-4 L26,-4" />
        <path d="M-16,20 L13,-4 M16,20 L-13,-4 M-11,-4 L4,-24 M11,-4 L-4,-24 M-19,44 L15,20 M19,44 L-15,20" strokeOpacity={0.7} />
        <path d="M-6,-40 L0,-52 L6,-40" />
      </g>
      <text y={74} textAnchor="middle" fontSize={13} fontWeight={700} fill="#e2e8f0">
        Utility Grid
      </text>
    </g>
  );
}

export default function PowerFlowTopology({ fleet }) {
  const router = useRouter();
  const [mode, setMode] = useState("3d");

  const unitQueries = useQueries({
    queries: fleet.map((d) => ({
      queryKey: queryKeys.devices.units(d.id),
      queryFn: () => fetchDeviceUnits(d.id),
      refetchInterval: 15000,
    })),
  });
  const unitsById = {};
  fleet.forEach((d, i) => {
    unitsById[d.id] = unitQueries[i]?.data;
  });
  const stamp = unitQueries.map((q) => q.dataUpdatedAt).join(",");

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const model = useMemo(() => buildModel(fleet, unitsById, Date.now()), [fleet, stamp]);
  const { groups, height, busY, total, maxUnit, maxGroup } = model;
  const exporting = total > 0;
  const tilted = mode === "3d";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500">
        <Legend color={SOLAR} label="Inverter output" anim />
        <Legend color={EXPORT} label="Export to grid" anim />
        <Legend color={IDLE} label="Offline (no data 20 min)" dashed />
        <div className="ml-auto inline-flex rounded-lg border border-(--border-solid) p-0.5">
          {[
            ["3d", "3D"],
            ["flat", "Flat"],
          ].map(([v, l]) => (
            <button
              key={v}
              type="button"
              onClick={() => setMode(v)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                mode === v ? "bg-orange-500 text-white" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <div
        className="overflow-hidden rounded-xl"
        style={{
          background: "radial-gradient(ellipse at 70% 30%, #1e293b 0%, #0b1220 60%, #050912 100%)",
          perspective: "1700px",
        }}
      >
        <div
          style={{
            transform: tilted ? "rotateX(16deg) scale(0.97)" : "none",
            transformOrigin: "50% 15%",
            transition: "transform 600ms cubic-bezier(.2,.8,.2,1)",
          }}
        >
          <svg viewBox={`0 0 ${W} ${height}`} className="block h-auto w-full" style={{ minWidth: 640 }}>
            <defs>
              <pattern id="pf-floor" width="32" height="32" patternUnits="userSpaceOnUse">
                <path d="M32 0H0V32" fill="none" stroke="#334155" strokeOpacity="0.28" strokeWidth="1" />
              </pattern>
              <linearGradient id="pf-block" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1e293b" />
                <stop offset="100%" stopColor="#0f172a" />
              </linearGradient>
              <filter id="pf-glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="2.4" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="pf-soft" x="-20%" y="-40%" width="140%" height="180%">
                <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor={SOLAR} floodOpacity="0.35" />
              </filter>
            </defs>

            <rect width={W} height={height} fill="url(#pf-floor)" />

            {/* links first, so blocks sit on top of them */}
            {groups.map((g) =>
              g.units.map((u) => (
                <FlowLink
                  key={`l-${g.id}-${u.id}`}
                  d={curve(INV_X + INV_W, u.y, HUB_X, g.y)}
                  power={u.power}
                  peak={maxUnit}
                  online={u.online}
                  color={SOLAR}
                />
              )),
            )}
            {groups.map((g) => (
              <FlowLink
                key={`h-${g.id}`}
                d={curve(HUB_X + HUB_W, g.y, BUS_X, busY)}
                power={g.power}
                peak={maxGroup}
                online={g.online}
                color={SOLAR}
              />
            ))}
            <FlowLink
              d={`M${BUS_X + BUS_W},${busY} L${GRID_X - 44},${busY}`}
              power={total}
              peak={total || 1}
              online={exporting}
              color={EXPORT}
            />

            {groups.map((g) => (
              <g key={`g-${g.id}`}>
                {g.units.length === 0 && (
                  <text x={INV_X + INV_W / 2} y={g.y + 4} textAnchor="middle" fontSize={11} fill="#64748b">
                    No inverters reported
                  </text>
                )}
                {g.units.map((u) => (
                  <Block
                    key={`u-${g.id}-${u.id}`}
                    x={INV_X}
                    y={u.y}
                    w={INV_W}
                    h={INV_H}
                    color={u.faulted ? "#ef4444" : u.online ? SOLAR : "#475569"}
                    glow={u.online && u.power > 0}
                    label={u.label}
                    onClick={() => router.push(`/devices/${g.id}/unit/${u.id}`)}
                  >
                    <StatusDot cx={14} cy={INV_H / 2} online={u.online} faulted={u.faulted} />
                    <text x={26} y={14} fontSize={11} fontWeight={700} fill="#e2e8f0">
                      {truncate(u.label, 18)}
                    </text>
                    <text x={26} y={27} fontSize={9.5} fill="#94a3b8">
                      {u.serial ? `SN ${u.serial}` : "—"}
                    </text>
                    <text
                      x={INV_W - 10}
                      y={INV_H / 2 + 4}
                      textAnchor="end"
                      fontSize={12}
                      fontWeight={700}
                      fill={u.online ? (u.power > 0 ? "#fbbf24" : "#cbd5e1") : "#64748b"}
                    >
                      {u.online ? formatPower(u.power) : "Offline"}
                    </text>
                  </Block>
                ))}

                <Block
                  x={HUB_X}
                  y={g.y}
                  w={HUB_W}
                  h={HUB_H}
                  color={g.online ? "#38bdf8" : "#475569"}
                  glow={g.online && g.power > 0}
                  label={g.name}
                  onClick={() => router.push(`/devices/${g.id}`)}
                >
                  <StatusDot cx={14} cy={15} online={g.online} />
                  <text x={26} y={19} fontSize={10} fontWeight={700} fill="#7dd3fc" letterSpacing="0.03em">
                    ORNATE DATALOGGER
                  </text>
                  <text x={12} y={35} fontSize={10.5} fontWeight={600} fill="#e2e8f0">
                    {truncate(g.name, 24)}
                  </text>
                  <text x={12} y={50} fontSize={11.5} fontWeight={700} fill={g.power > 0 ? "#fbbf24" : "#94a3b8"}>
                    {g.online ? formatPower(g.power) : "Offline"}
                  </text>
                </Block>
              </g>
            ))}

            <Block x={BUS_X} y={busY} w={BUS_W} h={BUS_H} color={EXPORT} glow={exporting}>
              <text x={BUS_W / 2} y={22} textAnchor="middle" fontSize={10} fontWeight={700} fill="#86efac" letterSpacing="0.08em">
                SITE AC BUS
              </text>
              <text x={BUS_W / 2} y={47} textAnchor="middle" fontSize={20} fontWeight={800} fill="#f8fafc">
                {formatPower(total)}
              </text>
              <text x={BUS_W / 2} y={65} textAnchor="middle" fontSize={9.5} fill="#94a3b8">
                {exporting ? "Exporting to grid" : "No export"}
              </text>
            </Block>

            <GridTower x={GRID_X + 4} y={busY - 8} active={exporting} />
          </svg>
        </div>
      </div>
    </div>
  );
}

function truncate(s, n) {
  if (!s) return "";
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function Legend({ color, label, dashed, anim }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="26" height="8" aria-hidden>
        <line
          x1="1"
          y1="4"
          x2="25"
          y2="4"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={dashed ? "3 4" : anim ? "6 5" : undefined}
          className={anim ? "pf-dash" : undefined}
        />
      </svg>
      {label}
    </span>
  );
}

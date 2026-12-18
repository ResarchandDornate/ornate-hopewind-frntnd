"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQueries } from "@tanstack/react-query";

import { fetchDeviceUnits, fetchMeter } from "@/lib/devicesApi";
import { OFFLINE_AFTER_MS } from "@/lib/deviceStatus";
import { formatPower, unitLabel } from "@/lib/format";
import { meterEnergy, sumMeterEnergy } from "@/lib/meterEnergy";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Live plant view. Power: every inverter -> the site AC bus -> the load meter
 * -> the grid. Data: each datalogger sits above its inverters and reads them
 * over a data link (cyan, dashed) - it is not in the power path. Drawn as solid 3D equipment (lit front / top / side faces) rather than
 * a tilted flat picture, so every label stays pin-sharp.
 *
 * A cable carries moving energy pulses only while power really flows through
 * it; an offline unit's cable is dark and dashed. Online/offline comes from the
 * backend's is_online (fresh data AND generation in the last 20 minutes).
 * Glow is done with pre-blurred radial gradients, not SVG filters, so dozens
 * of moving pulses stay cheap to animate.
 */

const W = 1180;
const ROW = 84; // inverter pitch - leaves clear space between inverters
const GROUP_GAP = 56;
const TOP = 40;
const D = 14; // depth of every block, in px along the oblique axis
const DY = 0.72; // vertical rise per px of depth

const TRUNK_X = 38; // vertical data-link trunk, left of the inverters
const INV = { x: 64, w: 236, h: 42 };
// The datalogger sits ABOVE its inverters, set in from their left edge.
const LOG = { x: 96, w: 204, h: 62, gap: 40 };
const ANTENNA_ROOM = 50;
const BUS = { x: 500, w: 176, h: 100 };
const METER = { x: 770, w: 160, h: 84 };
const GRID_X = 1090;

const SOLAR = "#f59e0b";
const EXPORT = "#22c55e";
const IMPORT = "#f43f5e";
const LOAD = "#a78bfa";

// Site wiring the telemetry cannot see: a third inverter on the AC bus that
// is NOT monitored and is not drawn. It mirrors the Fronius unit (same model,
// same array), so its output is taken as equal to the Fronius reading and is
// added to the site AC bus only. Match is on the unit's label/name.
const HIDDEN_MIRROR_OF = /fronius/i;
const DATA = "#38bdf8";

function isFresh(ts, now) {
  const t = ts ? new Date(ts).getTime() : NaN;
  return Number.isFinite(t) && now - t < OFFLINE_AFTER_MS;
}

export function buildModel(fleet, unitsById, now, metersById = {}) {
  const groups = fleet.map((device) => {
    const units = (unitsById[device.id]?.units ?? []).map((u) => {
      const online = typeof u.is_online === "boolean" ? u.is_online : isFresh(u.latest?.timestamp, now);
      const power = online ? Math.max(0, Number(u.latest?.power) || 0) : 0;
      return {
        id: u.unit_id,
        label: unitLabel(u),
        serial: u.serial_number,
        online,
        power,
        faulted: Boolean(online && (u.latest?.hw_fault || u.latest?.active_faults?.length)),
      };
    });
    const online = units.length ? units.some((u) => u.online) : device.status === "live";
    return {
      id: device.id,
      name: device.name || device.serial_number,
      online,
      units,
      power: units.reduce((s, u) => s + u.power, 0),
      // Unmonitored twin of the Fronius — counted on the bus, never drawn.
      hiddenPower: units
        .filter((u) => u.online && HIDDEN_MIRROR_OF.test(u.label))
        .reduce((s, u) => s + u.power, 0),
    };
  });

  // Offline loggers are left out of the drawing (display only - counts in the
  // header still cover every logger).
  const shown = groups.filter((g) => g.online);
  // Each group stacks top-down: datalogger, then its inverters below it.
  let y = TOP;
  for (const g of shown) {
    g.y = y + ANTENNA_ROOM + LOG.h / 2;
    let bottom = g.y + LOG.h / 2 + 30;
    g.units.forEach((u, i) => {
      u.y = g.y + LOG.h / 2 + LOG.gap + INV.h / 2 + i * ROW;
      bottom = u.y + INV.h / 2;
    });
    y = bottom + GROUP_GAP;
  }
  const content = y - GROUP_GAP + 24;

  const units = groups.flatMap((g) => g.units);
  const shownUnits = shown.flatMap((g) => g.units);
  // The bus sits level with the middle of the inverter stack it collects.
  const busY = shownUnits.length
    ? (Math.min(...shownUnits.map((u) => u.y)) + Math.max(...shownUnits.map((u) => u.y))) / 2
    : 180;
  // Tall enough for the grid tower and its label below the bus line.
  // Room under the meter for its import/export readout.
  const height = Math.max(content, 360, busY + 240);
  // Spread the incoming cables down the bus face so they do not all land on
  // one pixel.
  const reach = Math.min(BUS.h - 30, Math.max(0, (shownUnits.length - 1) * 18));
  shownUnits.forEach((u, i) => {
    u.busY = busY - reach / 2 + (shownUnits.length > 1 ? (i * reach) / (shownUnits.length - 1) : 0);
  });

  // Load meters on the RS485 bus of every logger. Their reading is shown as
  // reported, never added into generation.
  const meters = fleet.flatMap((device) =>
    (metersById[device.id]?.meters ?? []).map((m) => ({
      id: `${device.id}-${m.meter_id}`,
      meterId: m.meter_id,
      serial: m.meter_serial,
      online: isFresh(m.latest?.timestamp, now),
      power: m.latest?.power == null ? null : Number(m.latest.power),
      // Period energy from the lifetime counters (latest minus previous /
      // minus first-of-today) — see lib/meterEnergy.
      energy: meterEnergy(
        (metersById[device.id]?.results ?? []).filter((r) => r.meter_id === m.meter_id),
        now
      ),
    }))
  );
  const meterOnline = meters.filter((m) => m.online);
  const meter = meters.length
    ? {
        count: meters.length,
        online: meterOnline.length > 0,
        power: meterOnline.length ? meterOnline.reduce((s, m) => s + (m.power ?? 0), 0) : null,
        title: meters.length === 1 ? `Meter ${meters[0].meterId}` : `${meters.length} meters`,
        serial: meters.length === 1 ? meters[0].serial : null,
        energy: sumMeterEnergy(meterOnline.map((m) => m.energy)),
      }
    : null;

  // Site AC bus = every monitored inverter + the hidden Fronius twin.
  const total = groups.reduce((s, g) => s + g.power + g.hiddenPower, 0);
  // Meter active power is signed: negative = export, positive = import.
  //   load = site AC bus − export  (= bus + meter power)
  //   grid = site AC bus − load    (= −meter power; + export, − import)
  const meterKw = meter?.online && meter.power != null ? meter.power : null;
  const load = meterKw == null ? null : total + meterKw;
  const grid = meterKw == null ? null : total - load;
  return {
    load,
    grid,
    groups: shown,
    loggerCount: groups.length,
    height,
    busY,
    total,
    meter,
    maxUnit: Math.max(1, ...units.map((u) => u.power)),
    unitsOnline: units.filter((u) => u.online).length,
    unitCount: units.length,
    loggersOnline: groups.filter((g) => g.online).length,
  };
}

function curve(x1, y1, x2, y2) {
  const dx = (x2 - x1) * 0.55;
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

/* ------------------------------------------------------------------ shapes */

/**
 * Solid block: front face at (x, y-h/2), top and right faces receding up-right.
 * `tone` picks the face gradients defined in <defs>.
 */
function Block({ x, y, w, h, d = D, tone = "steel", rim, rimOn, children, onClick, label }) {
  const top = y - h / 2;
  const dy = d * DY;
  return (
    <g
      onClick={onClick}
      role={onClick ? "link" : undefined}
      aria-label={label}
      className={onClick ? "pf-node" : undefined}
      style={onClick ? { cursor: "pointer" } : undefined}
    >
      {/* contact shadow */}
      <ellipse cx={x + w / 2 + d / 2} cy={top + h + 5} rx={w / 2 + 14} ry={9} fill="url(#pf-shadow)" />
      {/* right face */}
      <polygon
        points={`${x + w},${top} ${x + w + d},${top - dy} ${x + w + d},${top + h - dy} ${x + w},${top + h}`}
        fill={`url(#pf-${tone}-side)`}
      />
      {/* top face */}
      <polygon
        points={`${x},${top} ${x + d},${top - dy} ${x + w + d},${top - dy} ${x + w},${top}`}
        fill={`url(#pf-${tone}-top)`}
      />
      {/* front face */}
      <rect x={x} y={top} width={w} height={h} fill={`url(#pf-${tone}-front)`} />
      <rect x={x} y={top} width={w} height={h} fill="url(#pf-sheen)" />
      {/* lit top edge */}
      <line x1={x} y1={top + 0.5} x2={x + w} y2={top + 0.5} stroke="#fff" strokeOpacity={0.28} />
      <line x1={x + w} y1={top} x2={x + w + d} y2={top - dy} stroke="#fff" strokeOpacity={0.14} />
      {/* status rim along the base */}
      {rim && (
        <>
          {rimOn && <rect x={x - 6} y={top + h - 6} width={w + 12} height={14} fill={`url(#pf-glow-${rim})`} />}
          <rect x={x} y={top + h - 2.5} width={w} height={2.5} fill={rimOn ? RIM[rim] : "#334155"} />
        </>
      )}
      <g transform={`translate(${x},${top})`}>{children}</g>
    </g>
  );
}

const RIM = { solar: SOLAR, export: EXPORT, cyan: "#38bdf8", red: "#ef4444", violet: "#a78bfa" };

function Led({ cx, cy, state }) {
  const color = state === "fault" ? "#ef4444" : state === "on" ? "#22c55e" : "#475569";
  return (
    <g>
      {state !== "off" && <circle cx={cx} cy={cy} r={8} fill={`url(#pf-glow-${state === "fault" ? "red" : "export"})`} className="pf-pulse" />}
      <circle cx={cx} cy={cy} r={3.6} fill={color} />
      <circle cx={cx - 1} cy={cy - 1} r={1.2} fill="#fff" opacity={state === "off" ? 0.15 : 0.6} />
    </g>
  );
}

/** Small LCD readout on an equipment front. */
function Lcd({ x, y, w, h, text, tone }) {
  const color = tone === "solar" ? "#fbbf24" : tone === "idle" ? "#94a3b8" : "#64748b";
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={3} fill="#020617" stroke="#1e293b" />
      <rect x={x + 1} y={y + 1} width={w - 2} height={h / 2} rx={2} fill="#fff" opacity={0.04} />
      <text
        x={x + w - 7}
        y={y + h / 2 + 4.5}
        textAnchor="end"
        fontSize={12.5}
        fontWeight={700}
        fill={color}
        style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontVariantNumeric: "tabular-nums" }}
      >
        {text}
      </text>
    </g>
  );
}

/** A cable: dark tube + lit core; moving pulses only while power flows. */
function Cable({ d, power, peak, online, color }) {
  const flowing = online && power > 0;
  const frac = flowing ? Math.min(1, power / peak) : 0;
  const core = flowing ? 2 + 2.6 * frac : 1.6;
  const dur = 4.4 - 2.8 * frac;
  const glow = color === EXPORT ? "export" : color === IMPORT ? "import" : color === LOAD ? "violet" : "solar";
  return (
    <g>
      <path d={d} fill="none" stroke="#020617" strokeWidth={core + 6} strokeLinecap="round" strokeOpacity={0.9} />
      <path
        d={d}
        fill="none"
        stroke={flowing ? color : "#334155"}
        strokeOpacity={flowing ? 0.55 : online ? 0.8 : 0.7}
        strokeWidth={core}
        strokeLinecap="round"
        strokeDasharray={online ? undefined : "3 6"}
      />
      {flowing && (
        <>
          <path
            d={d}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.55}
            strokeWidth={Math.max(1, core / 2.4)}
            strokeLinecap="round"
            strokeDasharray="2 22"
            className="pf-dash"
            style={{ animationDuration: `${dur.toFixed(2)}s` }}
          />
          {[0, 1].map((i) => (
            <g key={i} className="pf-particle">
              {[0, 1, 2, 3].map((t) => (
                <circle
                  key={t}
                  r={t === 0 ? 9 + 4 * frac : (3.2 + 1.6 * frac) * (1 - t * 0.22)}
                  fill={t === 0 ? `url(#pf-glow-${glow})` : t === 1 ? "#fff" : color}
                  opacity={t === 0 ? 1 : 1 - t * 0.25}
                >
                  <animateMotion
                    dur={`${dur.toFixed(2)}s`}
                    repeatCount="indefinite"
                    path={d}
                    begin={`-${((i * dur) / 2 + t * 0.07).toFixed(2)}s`}
                    calcMode="linear"
                  />
                </circle>
              ))}
            </g>
          ))}
        </>
      )}
    </g>
  );
}

/** Data link: logger <-> inverter. Thin cyan dashes marching toward the logger. */
function DataLink({ d, online }) {
  return (
    <g>
      <path d={d} fill="none" stroke="#020617" strokeWidth={5} strokeLinejoin="round" strokeOpacity={0.8} />
      <path
        d={d}
        fill="none"
        stroke={online ? DATA : "#334155"}
        strokeOpacity={online ? 0.9 : 0.7}
        strokeWidth={1.6}
        strokeLinejoin="round"
        strokeDasharray="4 6"
        className={online ? "pf-dash" : undefined}
      />
    </g>
  );
}

function Antenna({ x, y, online }) {
  return (
    <g>
      <line x1={x} y1={y} x2={x} y2={y - 22} stroke="#94a3b8" strokeWidth={2} strokeLinecap="round" />
      <circle cx={x} cy={y - 24} r={3} fill={online ? "#38bdf8" : "#475569"} />
      {online &&
        [9, 15, 21].map((r, i) => (
          <path
            key={r}
            d={`M${x - r * 0.7},${y - 24 - r * 0.45} A${r},${r} 0 0 1 ${x + r * 0.7},${y - 24 - r * 0.45}`}
            fill="none"
            stroke="#38bdf8"
            strokeWidth={1.6}
            strokeLinecap="round"
            className="pf-wave"
            style={{ animationDelay: `${i * 0.35}s` }}
          />
        ))}
    </g>
  );
}

function GridTower({ x, y, active, total, grid }) {
  const front = active ? "#86efac" : "#94a3b8";
  const back = active ? "#166534" : "#334155";
  const legs = "M-26,70 L-8,-44 L8,-44 L26,70";
  const arms = "M-40,-20 L40,-20 M-30,6 L30,6 M-8,-44 L0,-60 L8,-44";
  const lattice =
    "M-23,52 L18,30 M23,52 L-18,30 M-18,30 L13,6 M18,30 L-13,6 M-13,6 L5,-20 M13,6 L-5,-20 M-6,-20 L4,-44 M6,-20 L-4,-44";
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse cx={8} cy={74} rx={58} ry={11} fill="url(#pf-shadow)" />
      {active && <circle cx={0} cy={0} r={92} fill="url(#pf-glow-export)" opacity={0.55} className="pf-pulse" />}
      {/* rear frame, offset along the depth axis */}
      <g transform={`translate(${D},${-D * DY})`} stroke={back} strokeWidth={2} fill="none" strokeLinejoin="round">
        <path d={legs} />
        <path d={arms} />
      </g>
      {/* depth struts */}
      <g stroke={back} strokeWidth={1.4}>
        {[
          [-26, 70],
          [26, 70],
          [-40, -20],
          [40, -20],
          [-8, -44],
          [8, -44],
        ].map(([px, py]) => (
          <line key={`${px}${py}`} x1={px} y1={py} x2={px + D} y2={py - D * DY} />
        ))}
      </g>
      {/* front frame */}
      <g stroke={front} strokeWidth={2.4} fill="none" strokeLinejoin="round" strokeLinecap="round">
        <path d={legs} />
        <path d={arms} />
        <path d={lattice} strokeWidth={1.3} strokeOpacity={0.75} />
      </g>
      {/* insulators */}
      {[-40, -30, 30, 40].map((px) => (
        <g key={px}>
          <line x1={px} y1={px === -30 || px === 30 ? 6 : -20} x2={px} y2={(px === -30 || px === 30 ? 6 : -20) + 9} stroke="#e2e8f0" strokeWidth={2.2} />
          <circle cx={px} cy={(px === -30 || px === 30 ? 6 : -20) + 10} r={2.2} fill="#e2e8f0" />
        </g>
      ))}
      {/* lines leaving the scene */}
      {[
        [40, -10],
        [30, 16],
      ].map(([px, py]) => (
        <path
          key={py}
          d={`M${px},${py} Q${px + 40},${py + 18} ${px + 90},${py + 6}`}
          fill="none"
          stroke={active ? EXPORT : "#475569"}
          strokeOpacity={0.7}
          strokeWidth={1.4}
        />
      ))}
      <text y={100} textAnchor="middle" fontSize={11} fontWeight={700} letterSpacing="0.14em" fill="#94a3b8">
        UTILITY GRID
      </text>
      <text y={118} textAnchor="middle" fontSize={14} fontWeight={800} fill={grid != null && grid < 0 ? "#fda4af" : active ? "#86efac" : "#64748b"}>
        {grid != null
          ? grid < 0
            ? `${formatPower(-grid)} import`
            : grid > 0
              ? `${formatPower(grid)} export`
              : "No flow"
          : active
            ? `${formatPower(total)} export`
            : "No export"}
      </text>
    </g>
  );
}

/* ------------------------------------------------------------------ scene */

export default function PowerFlowTopology({ fleet }) {
  const router = useRouter();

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
  const meterQueries = useQueries({
    queries: fleet.map((d) => ({
      queryKey: queryKeys.devices.meter(d.id, "24h"),
      queryFn: () => fetchMeter(d.id, "24h"),
      refetchInterval: 30000,
    })),
  });
  const metersById = {};
  fleet.forEach((d, i) => {
    metersById[d.id] = meterQueries[i]?.data;
  });
  const stamp = [...unitQueries, ...meterQueries].map((q) => q.dataUpdatedAt).join(",");

  const model = useMemo(
    () => buildModel(fleet, unitsById, Date.now(), metersById),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fleet, stamp]
  );
  return <Scene model={model} onOpen={(href) => router.push(href)} />;
}

export function Scene({ model, onOpen }) {
  const { groups, height, busY, total, maxUnit, meter, load, grid } = model;
  // With a live meter the grid direction comes from its signed power;
  // without one, any generation is assumed to be leaving for the grid.
  const exporting = grid != null ? grid > 0 : total > 0;
  const busCy = busY;
  // Grid direction from the meter's counters over the last interval: more
  // imported than exported means the site drew from the grid.
  const last = meter?.online ? meter.energy?.last : null;
  const importing = grid != null && grid < 0;
  const gridFlow = grid == null ? total : Math.abs(grid);

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-[#1e293b]"
      style={{
        background:
          "radial-gradient(120% 90% at 75% 10%, #172554 0%, #0b1224 45%, #050814 100%)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05), 0 20px 50px -20px rgba(2,6,23,0.6)",
      }}
    >
      {/* header */}
      <div className="relative z-10 flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3">
        <span className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-300 ring-1 ring-emerald-400/25">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          Live
        </span>
        <span className="text-sm font-semibold tracking-tight text-[#f1f5f9]">Plant single-line view</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Chip label="Site AC bus" value={formatPower(total)} tone={total > 0 ? "amber" : "slate"} />
          {load != null && <Chip label="Load" value={formatPower(load)} tone="slate" />}
          {grid != null && (
            <Chip
              label={grid < 0 ? "Grid import" : "Grid export"}
              value={formatPower(Math.abs(grid))}
              tone={grid < 0 ? "slate" : "emerald"}
            />
          )}
          <Chip label="Inverters online" value={`${model.unitsOnline}/${model.unitCount}`} tone="emerald" />
          <Chip label="Loggers online" value={`${model.loggersOnline}/${model.loggerCount}`} tone="sky" />
        </div>
      </div>

      <div className="scroll-thin overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${height}`}
          className="block h-auto w-full"
          style={{ minWidth: 760, fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif" }}
          shapeRendering="geometricPrecision"
          textRendering="geometricPrecision"
        >
          <Defs />

          {/* perspective floor */}
          <g opacity={0.9} mask="url(#pf-floor-fade)">
            {Array.from({ length: 23 }, (_, i) => {
              const fx = (i - 11) * 110;
              return <line key={`v${i}`} x1={W / 2 + fx * 0.35} y1={0} x2={W / 2 + fx * 1.4} y2={height} stroke="#3b82f6" strokeOpacity={0.09} />;
            })}
            {Array.from({ length: 16 }, (_, i) => {
              const fy = height * Math.pow(i / 15, 1.6);
              return <line key={`h${i}`} x1={0} y1={fy} x2={W} y2={fy} stroke="#3b82f6" strokeOpacity={0.08} />;
            })}
          </g>
          {exporting && <ellipse cx={BUS.x + BUS.w / 2} cy={busCy + 30} rx={260} ry={90} fill="url(#pf-glow-export)" opacity={0.25} />}

          {/* column captions */}
          {[
            [TRUNK_X - 8, "DATALOGGERS & INVERTERS"],
            [BUS.x, "AC COLLECTION"],
            ...(meter ? [[METER.x, "LOAD METER"]] : []),
          ].map(([cx, t]) => (
            <text key={t} x={cx} y={22} fontSize={10} fontWeight={700} letterSpacing="0.18em" fill="#64748b">
              {t}
            </text>
          ))}

          {/* data links first, then power cables, equipment on top */}
          {groups.map((g) =>
            g.units.map((u) => (
              <DataLink
                key={`d-${g.id}-${u.id}`}
                d={`M${INV.x},${u.y} H${TRUNK_X} V${g.y} H${LOG.x}`}
                online={u.online}
              />
            )),
          )}
          {groups.map((g) =>
            g.units.map((u) => (
              <Cable
                key={`c-${g.id}-${u.id}`}
                d={curve(INV.x + INV.w + D, u.y - (D * DY) / 2, BUS.x, u.busY)}
                power={u.power}
                peak={maxUnit}
                online={u.online}
                color={SOLAR}
              />
            )),
          )}
          {meter ? (
            <>
              {importing ? (
                <Cable
                  d={`M${METER.x},${busCy - 6} L${BUS.x + BUS.w + 18},${busCy - 6}`}
                  power={gridFlow}
                  peak={gridFlow || 1}
                  online
                  color={IMPORT}
                />
              ) : (
                <Cable
                  d={`M${BUS.x + BUS.w + 18},${busCy - 6} L${METER.x},${busCy - 6}`}
                  power={gridFlow}
                  peak={gridFlow || 1}
                  online={exporting}
                  color={EXPORT}
                />
              )}
              {importing ? (
                // Drawn grid -> meter so the pulses travel INTO the site.
                <Cable
                  d={`M${GRID_X - 30},${busCy - 6} L${METER.x + METER.w + D},${busCy - 6}`}
                  power={gridFlow}
                  peak={gridFlow || 1}
                  online
                  color={IMPORT}
                />
              ) : (
                <Cable
                  d={`M${METER.x + METER.w + D},${busCy - 6} L${GRID_X - 30},${busCy - 6}`}
                  power={gridFlow}
                  peak={gridFlow || 1}
                  online={exporting}
                  color={EXPORT}
                />
              )}
            </>
          ) : (
            <Cable
              d={`M${BUS.x + BUS.w + 18},${busCy - 6} L${GRID_X - 30},${busCy - 6}`}
              power={total}
              peak={total || 1}
              online={exporting}
              color={EXPORT}
            />
          )}

          {groups.map((g) => (
            <g key={`g-${g.id}`}>
              {g.units.length === 0 && (
                <text x={INV.x + INV.w / 2} y={g.y + LOG.h / 2 + 22} textAnchor="middle" fontSize={11} fill="#475569">
                  No inverters reported
                </text>
              )}
              {g.units.map((u) => {
                const state = u.faulted ? "fault" : u.online ? "on" : "off";
                return (
                  <Block
                    key={`u-${g.id}-${u.id}`}
                    x={INV.x}
                    y={u.y}
                    w={INV.w}
                    h={INV.h}
                    tone={u.online ? "steel" : "dim"}
                    rim={u.faulted ? "red" : "solar"}
                    rimOn={u.faulted || (u.online && u.power > 0)}
                    label={u.label}
                    onClick={() => onOpen(`/devices/${g.id}/unit/${u.id}`)}
                  >
                    <Led cx={15} cy={INV.h / 2 - 1} state={state} />
                    <text x={28} y={17} fontSize={12} fontWeight={700} fill={u.online ? "#f1f5f9" : "#94a3b8"}>
                      {truncate(u.label, 17)}
                    </text>
                    <text x={28} y={31} fontSize={9.5} fill="#64748b" style={{ fontFamily: "ui-monospace, Menlo, monospace" }}>
                      {u.serial ? `SN ${u.serial}` : "SN —"}
                    </text>
                    <Lcd
                      x={INV.w - 92}
                      y={8}
                      w={84}
                      h={INV.h - 18}
                      text={u.online ? formatPower(u.power) : "OFFLINE"}
                      tone={u.online ? (u.power > 0 ? "solar" : "idle") : "off"}
                    />
                  </Block>
                );
              })}

              <Antenna x={LOG.x + LOG.w - 24 + D / 2} y={g.y - LOG.h / 2 - (D * DY) / 2} online={g.online} />
              <Block
                x={LOG.x}
                y={g.y}
                w={LOG.w}
                h={LOG.h}
                tone={g.online ? "navy" : "dim"}
                rim="cyan"
                rimOn={g.online}
                label={g.name}
                onClick={() => onOpen(`/devices/${g.id}`)}
              >
                <Led cx={15} cy={16} state={g.online ? "on" : "off"} />
                <text x={28} y={20} fontSize={9.5} fontWeight={800} letterSpacing="0.1em" fill="#7dd3fc">
                  ORNATE DATALOGGER
                </text>
                <text x={12} y={39} fontSize={11.5} fontWeight={600} fill="#e2e8f0">
                  {truncate(g.name, 27)}
                </text>
                <text x={12} y={54} fontSize={9.5} fill="#7dd3fc">
                  {g.online ? `Reading ${g.units.length} inverter${g.units.length === 1 ? "" : "s"}` : "Offline"}
                </text>
              </Block>
            </g>
          ))}

          <Block x={BUS.x} y={busCy} w={BUS.w} h={BUS.h} d={18} tone="emerald" rim="export" rimOn={exporting}>
            {/* cooling fins on the right face */}
            {Array.from({ length: 6 }, (_, i) => (
              <line
                key={i}
                x1={BUS.w + 3 + i * 2.4}
                y1={12 - i * 1.7}
                x2={BUS.w + 3 + i * 2.4}
                y2={BUS.h - 12 - i * 1.7}
                stroke="#022c22"
                strokeWidth={1.2}
              />
            ))}
            <text x={BUS.w / 2} y={22} textAnchor="middle" fontSize={9.5} fontWeight={800} letterSpacing="0.16em" fill="#86efac">
              SITE AC BUS
            </text>
            <text x={BUS.w / 2} y={56} textAnchor="middle" fontSize={24} fontWeight={800} fill="#f8fafc" style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatPower(total)}
            </text>
            <rect x={BUS.w / 2 - 52} y={68} width={104} height={20} rx={10} fill={exporting ? "#052e16" : "#0f172a"} stroke={exporting ? "#22c55e" : "#334155"} strokeOpacity={0.6} />
            <text x={BUS.w / 2} y={82} textAnchor="middle" fontSize={10} fontWeight={700} fill={exporting ? "#86efac" : "#64748b"}>
              {exporting ? "EXPORTING" : "IDLE"}
            </text>
          </Block>

          {groups.length === 0 && (
            <g>
              <text x={(INV.x + BUS.x) / 2} y={busCy - 6} textAnchor="middle" fontSize={15} fontWeight={700} fill="#94a3b8">
                No datalogger online right now
              </text>
              <text x={(INV.x + BUS.x) / 2} y={busCy + 16} textAnchor="middle" fontSize={11.5} fill="#64748b">
                Loggers appear here as soon as their inverters generate again
              </text>
            </g>
          )}

          {meter && (
            <Block
              x={METER.x}
              y={busCy - 6}
              w={METER.w}
              h={METER.h}
              tone={meter.online ? "violet" : "dim"}
              rim="violet"
              rimOn={meter.online}
              label="Load meter"
            >
              <Led cx={15} cy={16} state={meter.online ? "on" : "off"} />
              <text x={28} y={20} fontSize={9.5} fontWeight={800} letterSpacing="0.12em" fill="#c4b5fd">
                LOAD METER
              </text>
              <text x={12} y={37} fontSize={10.5} fontWeight={600} fill="#e2e8f0">
                {meter.title}
                {meter.serial ? ` · ${truncate(String(meter.serial), 10)}` : ""}
              </text>
              <Lcd
                x={10}
                y={46}
                w={METER.w - 20}
                h={26}
                text={meter.online && meter.power != null ? formatPower(meter.power) : "NO DATA"}
                tone={meter.online ? "solar" : "off"}
              />
            </Block>
          )}

          {load != null && (
            <>
              <Cable
                d={`M${BUS.x + BUS.w / 2},${busCy + BUS.h / 2 + 6} L${BUS.x + BUS.w / 2},${busCy + BUS.h / 2 + 62}`}
                power={Math.max(0, load)}
                peak={Math.max(1, total)}
                online
                color={LOAD}
              />
              <Block
                x={BUS.x}
                y={busCy + BUS.h / 2 + 62 + 34}
                w={BUS.w}
                h={68}
                tone="violet"
                rim="violet"
                rimOn={load > 0}
                label="Site load"
              >
                <text x={BUS.w / 2} y={18} textAnchor="middle" fontSize={9.5} fontWeight={800} letterSpacing="0.16em" fill="#c4b5fd">
                  SITE LOAD
                </text>
                <text x={BUS.w / 2} y={44} textAnchor="middle" fontSize={20} fontWeight={800} fill="#f8fafc" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatPower(load)}
                </text>
                <text x={BUS.w / 2} y={60} textAnchor="middle" fontSize={8.5} fill="#a5b4fc">
                  bus − grid export
                </text>
              </Block>
            </>
          )}

          {meter && <MeterEnergyPanel x={METER.x - 10} y={busCy + METER.h + 12} meter={meter} />}

          <GridTower x={GRID_X + 16} y={busCy - 10} active={exporting || importing} total={total} grid={grid} />
        </svg>
      </div>

      {/* legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/5 px-5 py-2.5 text-[11px] text-[#94a3b8]">
        <LegendItem color={SOLAR} label="Inverter output (moving = power flowing)" />
        <LegendItem color={EXPORT} label="Export to grid" />
        {meter && <LegendItem color={IMPORT} label="Import from grid" />}
        {load != null && <LegendItem color={LOAD} label="Site load" />}
        <LegendItem color={DATA} dashed label="Data link · datalogger reads inverter" />
        <LegendItem color="#475569" dashed label="Offline · no generation for 20 min" />
        <span className="ml-auto text-[#64748b]">Click any inverter or logger to open it</span>
      </div>
    </div>
  );
}

function kwh(v) {
  if (v == null) return "—";
  return `${v >= 100 ? v.toFixed(1) : v.toFixed(2)} kWh`;
}

// Import / export worked out from the meter's lifetime counters:
// last interval = latest − previous reading, today = latest − first of today.
function MeterEnergyPanel({ x, y, meter }) {
  const last = meter.online ? meter.energy?.last : null;
  const today = meter.energy?.today;
  const w = 180;
  const mono = { fontFamily: "ui-monospace, Menlo, monospace", fontVariantNumeric: "tabular-nums" };
  const row = (yy, label, value, color, sub) => (
    <g>
      <text x={10} y={yy} fontSize={9.5} fontWeight={700} fill={color}>{label}</text>
      <text x={w - 10} y={yy} fontSize={10.5} fontWeight={700} fill="#f1f5f9" textAnchor="end" style={mono}>
        {value}
      </text>
      {sub && (
        <text x={w - 10} y={yy + 11} fontSize={8.5} fill="#94a3b8" textAnchor="end" style={mono}>{sub}</text>
      )}
    </g>
  );
  const avg = (v) => (v == null ? null : `avg ${formatPower(v * 1000)}`);
  return (
    <g transform={`translate(${x},${y})`}>
      <rect width={w} height={132} rx={10} fill="#0b1224" fillOpacity={0.85} stroke="#a78bfa" strokeOpacity={0.3} />
      <text x={10} y={16} fontSize={8.5} fontWeight={800} letterSpacing="0.14em" fill="#c4b5fd">
        {last ? `LAST ${Math.round(last.minutes)} MIN` : "LAST INTERVAL"}
      </text>
      {last ? (
        <>
          {row(32, "▼ IMPORT", kwh(last.imp), "#fda4af", avg(last.impKw))}
          {row(57, "▲ EXPORT", kwh(last.exp), "#86efac", avg(last.expKw))}
        </>
      ) : (
        <text x={10} y={40} fontSize={10} fill="#64748b">Waiting for 2 readings</text>
      )}
      <line x1={10} x2={w - 10} y1={76} y2={76} stroke="#334155" />
      <text x={10} y={90} fontSize={8.5} fontWeight={800} letterSpacing="0.14em" fill="#c4b5fd">TODAY</text>
      {row(105, "▼ IMPORT", kwh(today?.imp), "#fda4af")}
      {row(121, "▲ EXPORT", kwh(today?.exp), "#86efac")}
    </g>
  );
}

function Chip({ label, value, tone }) {
  const tones = {
    amber: "text-amber-300 ring-amber-400/25 bg-amber-500/10",
    emerald: "text-emerald-300 ring-emerald-400/25 bg-emerald-500/10",
    sky: "text-sky-300 ring-sky-400/25 bg-sky-500/10",
    slate: "text-[#cbd5e1] ring-[#94a3b8]/20 bg-[#64748b]/10",
  };
  return (
    <span className={`inline-flex items-baseline gap-1.5 rounded-lg px-2.5 py-1 ring-1 ${tones[tone]}`}>
      <span className="text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">{label}</span>
      <span className="text-sm font-bold tabular-nums">{value}</span>
    </span>
  );
}

function LegendItem({ color, label, dashed }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="26" height="8" aria-hidden>
        <line x1="1" y1="4" x2="25" y2="4" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray={dashed ? "3 4" : undefined} />
      </svg>
      {label}
    </span>
  );
}

function Defs() {
  const faces = {
    steel: { front: ["#334155", "#1e293b"], top: ["#64748b", "#475569"], side: ["#1e293b", "#0f172a"] },
    dim: { front: ["#1e293b", "#111827"], top: ["#334155", "#1e293b"], side: ["#111827", "#0b1120"] },
    navy: { front: ["#1e3a5f", "#0f2340"], top: ["#3b6a9a", "#2a5580"], side: ["#0f2340", "#081a30"] },
    emerald: { front: ["#065f46", "#064e3b"], top: ["#10b981", "#059669"], side: ["#064e3b", "#022c22"] },
    violet: { front: ["#3b2a6b", "#2a1d52"], top: ["#7c5cd6", "#5b3fb5"], side: ["#2a1d52", "#1a1238"] },
  };
  const glows = { solar: SOLAR, export: EXPORT, import: IMPORT, cyan: "#38bdf8", red: "#ef4444", violet: "#a78bfa" };
  return (
    <defs>
      {Object.entries(faces).map(([k, f]) => (
        <g key={k}>
          <linearGradient id={`pf-${k}-front`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={f.front[0]} />
            <stop offset="100%" stopColor={f.front[1]} />
          </linearGradient>
          <linearGradient id={`pf-${k}-top`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor={f.top[0]} />
            <stop offset="100%" stopColor={f.top[1]} />
          </linearGradient>
          <linearGradient id={`pf-${k}-side`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={f.side[0]} />
            <stop offset="100%" stopColor={f.side[1]} />
          </linearGradient>
        </g>
      ))}
      <linearGradient id="pf-sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#fff" stopOpacity="0.09" />
        <stop offset="45%" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
      <radialGradient id="pf-shadow">
        <stop offset="0%" stopColor="#000" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#000" stopOpacity="0" />
      </radialGradient>
      {Object.entries(glows).map(([k, c]) => (
        <radialGradient key={k} id={`pf-glow-${k}`}>
          <stop offset="0%" stopColor={c} stopOpacity="0.85" />
          <stop offset="40%" stopColor={c} stopOpacity="0.28" />
          <stop offset="100%" stopColor={c} stopOpacity="0" />
        </radialGradient>
      ))}
      <linearGradient id="pf-fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#fff" stopOpacity="0" />
        <stop offset="35%" stopColor="#fff" stopOpacity="0.6" />
        <stop offset="100%" stopColor="#fff" stopOpacity="1" />
      </linearGradient>
      <mask id="pf-floor-fade">
        <rect width="100%" height="100%" fill="url(#pf-fade)" />
      </mask>
    </defs>
  );
}

function truncate(s, n) {
  if (!s) return "";
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

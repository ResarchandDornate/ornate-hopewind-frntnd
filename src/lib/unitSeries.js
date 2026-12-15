import { seriesColor } from "@/lib/chartTheme";
import { formatBucketLabel } from "@/lib/format";

/** Dash per series WITHIN one inverter: solid, dashed, dotted, … */
export const LINE_DASHES = [undefined, "7 4", "2 3", "10 3 2 3"];

/**
 * Merge several inverters' readings onto one time axis for a single chart.
 *
 * Inverters report on their own clocks, so raw rows never share a timestamp
 * and a tooltip would only ever show one unit. Rows are snapped to fixed
 * buckets (the chart interval) and a unit with no reading in a bucket carries
 * its last value forward for up to `carryBuckets` — enough to bridge one late
 * report without inventing data across a real gap such as night.
 *
 * `series(reading)` returns { suffix: value } for one reading, e.g.
 * { "PV1": 7.2, "PV2": 6.9 }. Every inverter keeps ONE colour; its series are
 * told apart by dash pattern.
 */
export function mergeUnitSeries(groups, series, { bucketMinutes = 15, carryBuckets = 2 } = {}) {
  const size = bucketMinutes * 60 * 1000;
  const buckets = new Map(); // bucket start -> row
  const lines = [];

  groups.forEach((group, groupIndex) => {
    const suffixes = [];
    // Oldest first, so a later reading in the same bucket wins.
    const rows = [...group.rows].sort(
      (a, b) => new Date(a.timestamp) - new Date(b.timestamp)
    );
    for (const reading of rows) {
      const t = Math.floor(new Date(reading.timestamp).getTime() / size) * size;
      if (Number.isNaN(t)) continue;
      const values = series(reading) || {};
      let row = buckets.get(t);
      if (!row) buckets.set(t, (row = { t }));
      for (const [suffix, value] of Object.entries(values)) {
        if (!suffixes.includes(suffix)) suffixes.push(suffix);
        if (value !== null && value !== undefined && !Number.isNaN(Number(value))) {
          row[`g${groupIndex}_${suffix}`] = Number(value);
        }
      }
    }
    suffixes.forEach((suffix, i) =>
      lines.push({
        key: `g${groupIndex}_${suffix}`,
        name: `${group.label} · ${suffix}`,
        color: seriesColor(groupIndex),
        dash: LINE_DASHES[i % LINE_DASHES.length],
      })
    );
  });

  const data = [...buckets.values()].sort((a, b) => a.t - b.t);
  // Fill every bucket on the axis so the x spacing is real time, then carry
  // each line's last value across short gaps.
  // (Skipped on very long ranges, where it would mean tens of thousands of
  // empty rows.)
  const span = data.length ? (data[data.length - 1].t - data[0].t) / size : 0;
  const filled = [];
  for (let i = 0; i < data.length; i += 1) {
    filled.push(data[i]);
    const next = data[i + 1];
    if (next && span <= 4000) for (let t = data[i].t + size; t < next.t; t += size) filled.push({ t });
  }
  for (const line of lines) {
    let last = null;
    let age = 0;
    for (const row of filled) {
      if (row[line.key] !== undefined) {
        last = row[line.key];
        age = 0;
      } else if (last !== null && age < carryBuckets) {
        age += 1;
        row[line.key] = last;
      } else {
        last = null;
      }
    }
  }
  for (const row of filled) row.label = formatBucketLabel(new Date(row.t), "minute");
  return { data: filled, lines };
}

// Period energy from the meter's LIFETIME counters.
//
// KWHIMP / KWHEXP are running totals since the meter was installed, so a
// single reading says nothing about now. The difference between two readings
// is exactly the energy that moved in between:
//   imported = imp(t2) - imp(t1)      exported = exp(t2) - exp(t1)
// and dividing by the gap gives the average power over it.

const MAX_GAP_MIN = 60; // a longer gap is a data hole, not "the last interval"

function num(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// A counter that went DOWN was reset or misread — no usable delta.
function delta(a, b) {
  const x = num(a);
  const y = num(b);
  if (x == null || y == null || y < x) return null;
  return y - x;
}

/**
 * @param rows  meter readings for ONE meter, any order
 * @param now   ms epoch (for "today")
 * @returns { last: {imp, exp, minutes, impKw, expKw, at}, today: {imp, exp, since} } | null
 */
export function meterEnergy(rows, now = Date.now()) {
  const live = (rows ?? [])
    .filter((r) => !r.queued_offline && r.timestamp)
    .map((r) => ({ ...r, t: new Date(r.timestamp).getTime() }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t);
  if (live.length === 0) return null;

  const latest = live[live.length - 1];
  const prev = live.length > 1 ? live[live.length - 2] : null;

  let last = null;
  if (prev) {
    const minutes = (latest.t - prev.t) / 60000;
    if (minutes > 0 && minutes <= MAX_GAP_MIN) {
      const imp = delta(prev.energy_import_kwh, latest.energy_import_kwh);
      const exp = delta(prev.energy_export_kwh, latest.energy_export_kwh);
      last = {
        imp,
        exp,
        minutes,
        impKw: imp == null ? null : imp / (minutes / 60),
        expKw: exp == null ? null : exp / (minutes / 60),
        at: latest.timestamp,
      };
    }
  }

  // "Today" = since local midnight: latest minus the first reading of the day.
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const first = live.find((r) => r.t >= midnight.getTime());
  const today =
    first && first !== latest
      ? {
          imp: delta(first.energy_import_kwh, latest.energy_import_kwh),
          exp: delta(first.energy_export_kwh, latest.energy_export_kwh),
          since: first.timestamp,
        }
      : null;

  return { last, today };
}

/** Sum several meters' results (null-safe). */
export function sumMeterEnergy(list) {
  const items = list.filter(Boolean);
  if (items.length === 0) return null;
  const add = (pick) => {
    const vals = items.map(pick).filter((v) => v != null);
    return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
  };
  const lasts = items.map((i) => i.last).filter(Boolean);
  return {
    last: lasts.length
      ? {
          imp: add((i) => i.last?.imp),
          exp: add((i) => i.last?.exp),
          impKw: add((i) => i.last?.impKw),
          expKw: add((i) => i.last?.expKw),
          minutes: Math.round(lasts[0].minutes),
          at: lasts[0].at,
        }
      : null,
    today: items.some((i) => i.today)
      ? { imp: add((i) => i.today?.imp), exp: add((i) => i.today?.exp) }
      : null,
  };
}

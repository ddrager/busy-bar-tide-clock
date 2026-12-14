// Tide predictions from the NOAA CO-OPS Data API (public, no key).
// https://api.tidesandcurrents.noaa.gov/api/prod/

export type Tide = {
  /** Unix milliseconds. */
  t: number;
  /** Height above MLLW, in the units that were asked for. */
  h: number;
  high: boolean;
};

export type Table = {
  station: string;
  metric: boolean;
  /** Chronological. */
  tides: Tide[];
};

/** The request never reached NOAA, or the answer was not usable JSON. */
export class OfflineError extends Error {}

/** NOAA answered, but has no predictions for this station. */
export class StationError extends Error {}

const BASE = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";

/** Far enough back to catch the previous turn of the tide, even at diurnal stations. */
const BACK_MS = 14 * 3600 * 1000;

/** Hours of predictions per request: the look-back plus two days ahead. */
const RANGE_H = 62;

/** More than a request can hold; a guard against a runaway response. */
const MAX_TIDES = 16;

const CACHE_KEY = "tides";

const pad = (n: number) => (n < 10 ? "0" : "") + n;

/** "yyyyMMdd HH:mm" in UTC, URL-encoded. */
function stamp(ms: number): string {
  const d = new Date(ms);
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `%20${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  );
}

/** "2026-12-14 17:00" in UTC. Parsed by hand: Date.parse differs between runtimes. */
function parseTime(text: string): number {
  return Date.UTC(
    Number(text.slice(0, 4)),
    Number(text.slice(5, 7)) - 1,
    Number(text.slice(8, 10)),
    Number(text.slice(11, 13)),
    Number(text.slice(14, 16)),
  );
}

type Reply = {
  predictions?: { t?: string; v?: string; type?: string }[];
  error?: { message?: string };
};

export async function fetchTides(station: string, metric: boolean, now: number): Promise<Table> {
  const url =
    `${BASE}?product=predictions&interval=hilo&datum=MLLW&time_zone=gmt&format=json` +
    `&application=BusyBarTideClock&station=${station}&units=${metric ? "metric" : "english"}` +
    `&begin_date=${stamp(now - BACK_MS)}&range=${RANGE_H}`;

  let data: Reply;
  try {
    const res = await fetch(url);
    data = (await res.json()) as Reply;
  } catch (err) {
    throw new OfflineError(err instanceof Error ? err.message : String(err));
  }

  const list = data.predictions;
  if (!list || list.length === 0) {
    throw new StationError(data.error?.message ?? "no predictions");
  }

  const tides: Tide[] = [];
  for (let i = 0; i < list.length && tides.length < MAX_TIDES; i++) {
    const row = list[i]!;
    const t = parseTime(row.t ?? "");
    const h = Number(row.v);
    if (Number.isFinite(t) && Number.isFinite(h)) {
      tides.push({ t, h, high: row.type === "H" });
    }
  }
  if (tides.length === 0) throw new StationError("no predictions");

  return { station, metric, tides };
}

/** Index of the first tide still ahead of `now`, or -1. */
export function nextIndex(tides: readonly Tide[], now: number): number {
  for (let i = 0; i < tides.length; i++) {
    if (tides[i]!.t > now) return i;
  }
  return -1;
}

/**
 * Where the water stands between the lowest and the highest tide in the table, 0..1.
 * Between two turns the height follows half a cosine, the usual rule-of-twelfths shape.
 */
export function waterLevel(tides: readonly Tide[], now: number): number {
  const i = nextIndex(tides, now);
  if (i < 1) return 0.5;

  const prev = tides[i - 1]!;
  const next = tides[i]!;
  const p = (now - prev.t) / (next.t - prev.t);
  const h = prev.h + ((next.h - prev.h) * (1 - Math.cos(Math.PI * p))) / 2;

  let min = tides[0]!.h;
  let max = min;
  for (let k = 1; k < tides.length; k++) {
    const v = tides[k]!.h;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < 0.01) return 0.5;

  return Math.min(1, Math.max(0, (h - min) / (max - min)));
}

// Predictions stay valid for as long as they reach, so the last table is kept for launches
// without Wi-Fi. One small write per successful fetch.

type Cached = { s: string; m: 0 | 1; e: [number, number, 0 | 1][] };

export function saveTable(table: Table): void {
  try {
    const cached: Cached = {
      s: table.station,
      m: table.metric ? 1 : 0,
      e: table.tides.map((tide) => [tide.t / 60000, Math.round(tide.h * 100), tide.high ? 1 : 0]),
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
  } catch {
    // A full or missing store only costs the offline start.
  }
}

/** The cached table, if it is for this station and these units. */
export function loadTable(station: string, metric: boolean): Table | null {
  try {
    const text = localStorage.getItem(CACHE_KEY);
    if (!text) return null;

    const cached = JSON.parse(text) as Cached;
    if (cached.s !== station || (cached.m === 1) !== metric || !Array.isArray(cached.e)) return null;

    return {
      station,
      metric,
      tides: cached.e.map(([t, h, high]) => ({ t: t * 60000, h: h / 100, high: high === 1 })),
    };
  } catch {
    return null;
  }
}

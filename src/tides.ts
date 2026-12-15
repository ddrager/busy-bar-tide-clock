// Tide predictions.
//
// NOAA CO-OPS (https://api.tidesandcurrents.noaa.gov/api/prod/) is asked first: station
// predictions for the United States and its territories, public, no key.
//
// Open-Meteo Marine (https://open-meteo.com/en/docs/marine-weather-api) is the backup for a place
// anywhere else, or when NOAA has no answer. It is a sea-level model on an 8 km grid, hourly, so
// its tides are approximate: times can be most of an hour out, heights are above mean sea level
// rather than a chart datum, and sheltered waters may have no data at all.

import type { Place } from "./settings.ts";

export type Tide = {
  /** Unix milliseconds. */
  t: number;
  /** Height in the units that were asked for: above MLLW from NOAA, above mean sea level from Open-Meteo. */
  h: number;
  high: boolean;
};

/** What to ask for. */
export type Query = {
  /** NOAA station ID, or "" for none. */
  station: string;
  place: Place | null;
  metric: boolean;
};

export type Table = {
  /** Identifies the query the table answers. */
  key: string;
  /** From the Open-Meteo model rather than NOAA station predictions. */
  approx: boolean;
  /** Chronological. */
  tides: Tide[];
};

/** The request never reached the service, or the answer was not usable JSON. */
export class OfflineError extends Error {}

/** The service answered, but has no tides for this station or place; or neither is set. */
export class StationError extends Error {}

const NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const OPEN_METEO = "https://marine-api.open-meteo.com/v1/marine";

/** Far enough back to catch the previous turn of the tide, even at diurnal stations. */
const BACK_MS = 14 * 3600 * 1000;

/** Hours of NOAA predictions per request: the look-back plus two days ahead. */
const RANGE_H = 62;

/** More than a request can hold; a guard against a runaway response. */
const MAX_TIDES = 16;

const FEET_PER_METER = 3.28084;

const CACHE_KEY = "tides";

const pad = (n: number) => (n < 10 ? "0" : "") + n;

export function queryKey(query: Query): string {
  const place = query.place ? `${query.place.lat.toFixed(4)},${query.place.lon.toFixed(4)}` : "";
  return `${query.station}|${place}|${query.metric ? "m" : "ft"}`;
}

async function getJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url);
    return await res.json();
  } catch (err) {
    throw new OfflineError(err instanceof Error ? err.message : String(err));
  }
}

// NOAA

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

type NoaaReply = {
  predictions?: { t?: string; v?: string; type?: string }[];
  error?: { message?: string };
};

async function fetchNoaa(station: string, metric: boolean, now: number): Promise<Tide[]> {
  const data = (await getJson(
    `${NOAA}?product=predictions&interval=hilo&datum=MLLW&time_zone=gmt&format=json` +
      `&application=BusyBarTideClock&station=${station}&units=${metric ? "metric" : "english"}` +
      `&begin_date=${stamp(now - BACK_MS)}&range=${RANGE_H}`,
  )) as NoaaReply | null;

  const list = data?.predictions;
  if (!list || list.length === 0) {
    throw new StationError(data?.error?.message ?? "no predictions");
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

  return tides;
}

// Open-Meteo

type MeteoReply = {
  hourly?: { time?: number[]; sea_level_height_msl?: (number | null)[] };
  error?: boolean;
  reason?: string;
};

/**
 * The turns of the tide in an hourly series of sea levels: every sample higher, or lower, than
 * both its neighbours, moved to the top of the parabola through the three.
 */
export function turns(time: readonly number[], level: readonly (number | null)[], scale: number): Tide[] {
  const tides: Tide[] = [];
  for (let i = 1; i + 1 < level.length && tides.length < MAX_TIDES; i++) {
    const a = level[i - 1];
    const b = level[i];
    const c = level[i + 1];
    if (typeof a !== "number" || typeof b !== "number" || typeof c !== "number") continue;

    const high = b > a && b >= c;
    if (!high && !(b < a && b <= c)) continue;

    // Vertex of the parabola, in samples from the middle one: within half a sample either way.
    const bend = a - 2 * b + c;
    const shift = bend === 0 ? 0 : (0.5 * (a - c)) / bend;
    const step = time[i + 1]! - time[i]!;

    tides.push({
      t: (time[i]! + shift * step) * 1000,
      h: (b - 0.25 * (a - c) * shift) * scale,
      high,
    });
  }
  return tides;
}

async function fetchOpenMeteo(place: Place, metric: boolean): Promise<Tide[]> {
  // Yesterday, for the previous turn of the tide, through the day after tomorrow.
  const data = (await getJson(
    `${OPEN_METEO}?latitude=${place.lat.toFixed(4)}&longitude=${place.lon.toFixed(4)}` +
      "&hourly=sea_level_height_msl&timeformat=unixtime&past_days=1&forecast_days=3",
  )) as MeteoReply | null;

  const time = data?.hourly?.time;
  const level = data?.hourly?.sea_level_height_msl;
  if (!time || !level) throw new StationError(data?.reason ?? "no sea level");

  const tides = turns(time, level, metric ? 1 : FEET_PER_METER);
  if (tides.length === 0) throw new StationError("no sea level at this place");

  return tides;
}

/** NOAA when a station is set, then Open-Meteo when a place is; the first that has tides wins. */
export async function fetchTides(query: Query, now: number): Promise<Table> {
  const key = queryKey(query);
  let offline = false;

  if (query.station) {
    try {
      return { key, approx: false, tides: await fetchNoaa(query.station, query.metric, now) };
    } catch (err) {
      if (!query.place) throw err;
      offline = err instanceof OfflineError;
    }
  }

  if (query.place) {
    try {
      return { key, approx: true, tides: await fetchOpenMeteo(query.place, query.metric) };
    } catch (err) {
      // With no answer from either, "offline" is the likelier story than two empty services.
      if (offline && err instanceof StationError) throw new OfflineError(err.message);
      throw err;
    }
  }

  throw new StationError("no station or place set");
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

type Cached = { k: string; a: 0 | 1; e: [number, number, 0 | 1][] };

export function saveTable(table: Table): void {
  try {
    const cached: Cached = {
      k: table.key,
      a: table.approx ? 1 : 0,
      e: table.tides.map((tide) => [Math.round(tide.t / 60000), Math.round(tide.h * 100), tide.high ? 1 : 0]),
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
  } catch {
    // A full or missing store only costs the offline start.
  }
}

/** The cached table, if it answers this query. */
export function loadTable(query: Query): Table | null {
  try {
    const text = localStorage.getItem(CACHE_KEY);
    if (!text) return null;

    const cached = JSON.parse(text) as Cached;
    if (cached.k !== queryKey(query) || !Array.isArray(cached.e)) return null;

    return {
      key: cached.k,
      approx: cached.a === 1,
      tides: cached.e.map(([t, h, high]) => ({ t: t * 60000, h: h / 100, high: high === 1 })),
    };
  } catch {
    return null;
  }
}

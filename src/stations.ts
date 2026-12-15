// Finds the NOAA tide station nearest to a place, from the table in stationData.ts.
//
// The device's interpreter needs about a millisecond per station, and a search of the whole table
// would freeze the app, and every request it has in flight, for seconds. So the search reads only
// the band of latitude that can hold a station within range, found by bisection in the sorted
// table, and gives the processor back between small batches.

import { ALPHABET, PREFIXES, STATIONS } from "./stationData.ts";

/** Characters per station: 4 for the ID, 3 for the latitude, 3 for the longitude. */
const RECORD = 10;

const COUNT = Math.floor(STATIONS.length / RECORD);

const KM_PER_DEGREE = 111.19;

/** Stations read between two pauses: a few tens of milliseconds of work. */
const BATCH = 30;

const PAUSE_MS = 20;

export type Nearest = {
  id: string;
  km: number;
};

const value: number[] = [];
for (let i = 0; i < ALPHABET.length; i++) value[ALPHABET.charCodeAt(i)] = i;

function read(at: number, width: number): number {
  let n = 0;
  for (let i = 0; i < width; i++) n = n * 64 + value[STATIONS.charCodeAt(at + i)]!;
  return n;
}

const latitude = (index: number) => read(index * RECORD + 4, 3) / 1000 - 90;

function decodeId(code: number): string {
  if (code < 10_000_000) return ("000000" + code).slice(-7);
  const rest = code - 10_000_000;
  return PREFIXES[Math.floor(rest / 10_000) - 1]! + ("000" + (rest % 10_000)).slice(-4);
}

/** Index of the first station at or north of `lat`. */
function firstFrom(lat: number): number {
  let low = 0;
  let high = COUNT;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (latitude(middle) < lat) low = middle + 1;
    else high = middle;
  }
  return low;
}

const pause = () => new Promise<void>((done) => setTimeout(done, PAUSE_MS));

/** The station nearest to a place, if one is within `maxKm`. */
export async function nearestStation(lat: number, lon: number, maxKm: number): Promise<Nearest | null> {
  const reach = maxKm / KM_PER_DEGREE;
  const end = firstFrom(lat + reach);

  // Degrees of longitude shrink with latitude; near one place a flat map is close enough.
  const shrink = Math.cos((lat * Math.PI) / 180);

  let best = -1;
  let bestSquare = reach * reach;
  for (let index = firstFrom(lat - reach), batch = 0; index < end; index++) {
    if (++batch > BATCH) {
      batch = 0;
      await pause();
    }

    const at = index * RECORD;
    let dx = Math.abs(read(at + 7, 3) / 500 - 180 - lon);
    if (dx > 180) dx = 360 - dx;
    dx *= shrink;
    if (dx > reach) continue;

    const dy = read(at + 4, 3) / 1000 - 90 - lat;
    const square = dx * dx + dy * dy;
    if (square <= bestSquare) {
      bestSquare = square;
      best = at;
    }
  }

  if (best < 0) return null;
  return { id: decodeId(read(best, 4)), km: Math.sqrt(bestSquare) * KM_PER_DEGREE };
}

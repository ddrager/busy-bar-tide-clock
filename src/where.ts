// Where the BUSY Bar is, for a first run with no setup.
//
// This is the lookup behind the "Auto" location of BUSY's own Weather app: the BUSY apps backend
// places the device by its IP address and says where in its forecast reply. Nothing but that
// place is read from the reply. The request is authorised with the device key; without it the
// backend refuses.
//
// The lookup is not a documented API for third-party apps, so everything here is allowed to
// fail: the app then asks for a location in its settings instead.

const LOOKUP = "https://apps-api.busy.app/weather/v1/forecast";

const CACHE_KEY = "where";

export type Spot = {
  lat: number;
  lon: number;
  /** The place as the backend names it, or "". */
  name: string;
  /** When it was looked up, Unix milliseconds. */
  at: number;
};

type Reply = {
  location?: { latitude?: unknown; longitude?: unknown; name?: unknown };
};

/** `dispatcher` is the runtime's extension of fetch(); it is not in lib.dom. */
type DeviceKeyInit = RequestInit & { dispatcher: { connect: { useDeviceKey: boolean } } };

const SIGNED: DeviceKeyInit = { dispatcher: { connect: { useDeviceKey: true } } };

function valid(lat: unknown, lon: unknown): boolean {
  return typeof lat === "number" && typeof lon === "number" && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/** Rejects when the backend cannot be reached, refuses, or answers without a place. */
export async function lookupSpot(now: number): Promise<Spot> {
  const res = await fetch(LOOKUP, SIGNED);
  if (!res.ok) throw new Error(`location lookup: HTTP ${res.status}`);

  const place = ((await res.json()) as Reply | null)?.location;
  if (!place || !valid(place.latitude, place.longitude)) throw new Error("location lookup: no place in the reply");

  return {
    lat: place.latitude as number,
    lon: place.longitude as number,
    name: typeof place.name === "string" ? place.name : "",
    at: now,
  };
}

export function saveSpot(spot: Spot): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(spot));
  } catch {
    // Without the cache the next launch just looks the place up again.
  }
}

export function loadSpot(): Spot | null {
  try {
    const text = localStorage.getItem(CACHE_KEY);
    if (!text) return null;

    const spot = JSON.parse(text) as Partial<Spot> | null;
    if (!spot || !valid(spot.lat, spot.lon) || typeof spot.at !== "number") return null;

    return { lat: spot.lat!, lon: spot.lon!, name: typeof spot.name === "string" ? spot.name : "", at: spot.at };
  } catch {
    return null;
  }
}

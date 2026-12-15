import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";

/** A fixed place on the map. */
export type Place = { lat: number; lon: number };

export type Settings = {
  /** NOAA CO-OPS station ID, or "" for none. */
  station: string;
  /** Where Open-Meteo is asked when NOAA has nothing; null until a place is picked. */
  place: Place | null;
  metric: boolean;
  clock24: boolean;
};

/** Must match "version" in appmeta/settings.json. */
const VERSION = 2;

/** Must mirror the "default" of every field in appmeta/settings.json. */
export const DEFAULTS: Settings = {
  station: "9447130",
  place: null,
  metric: false,
  clock24: false,
};

/** Station IDs are short alphanumerics; anything else never reaches the URL. */
const STATION = /^[A-Za-z0-9]{1,10}$/;

/** The geolocation field as the firmware stores it. */
type GeoValue = { mode?: string; lat?: unknown; lon?: unknown };

/** A picked place, or null: "auto" has no coordinates the app could use. */
function readPlace(value: unknown): Place | null {
  const geo = value as GeoValue | null | undefined;
  if (!geo || geo.mode !== "fixed") return null;

  const { lat, lon } = geo;
  if (typeof lat !== "number" || typeof lon !== "number") return null;
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;

  return { lat, lon };
}

function fromValues(values: Record<string, unknown>): Settings {
  const raw = values["station"];
  const station = typeof raw === "string" ? raw.trim() : DEFAULTS.station;
  return {
    // An emptied or mistyped field means no station, not Seattle.
    station: STATION.test(station) ? station : "",
    place: readPlace(values["location"]),
    metric: values["units"] === "meters",
    clock24: values["clock"] === "24h",
  };
}

/** Never rejects: a failure or a version mismatch gives null, and the caller keeps what it has. */
export async function loadSettings(): Promise<Settings | null> {
  try {
    const doc = await device.AppsSettingsGet({ app_id: manifest.id });
    if (doc.version !== VERSION) return null;
    return fromValues(doc.values);
  } catch {
    // Older firmware: fall back to the runtime's Settings global, if it has one.
    const values = await loadValues();
    return values ? fromValues(values) : null;
  }
}

export function sameSettings(a: Settings, b: Settings): boolean {
  return (
    a.station === b.station &&
    a.place?.lat === b.place?.lat &&
    a.place?.lon === b.place?.lon &&
    a.metric === b.metric &&
    a.clock24 === b.clock24
  );
}

import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";

export type Settings = {
  /** NOAA CO-OPS station ID. */
  station: string;
  metric: boolean;
  clock24: boolean;
};

/** Must match "version" in appmeta/settings.json. */
const VERSION = 1;

/** Must mirror the "default" of every field in appmeta/settings.json. */
export const DEFAULTS: Settings = {
  station: "9447130",
  metric: false,
  clock24: false,
};

/** Station IDs are short alphanumerics; anything else never reaches the URL. */
const STATION = /^[A-Za-z0-9]{1,10}$/;

function fromValues(values: Record<string, unknown>): Settings {
  const raw = typeof values["station"] === "string" ? values["station"].trim() : "";
  return {
    station: STATION.test(raw) ? raw : DEFAULTS.station,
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
  return a.station === b.station && a.metric === b.metric && a.clock24 === b.clock24;
}

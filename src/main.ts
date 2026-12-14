import manifest from "./appmeta/manifest.json";
import { Screen, type Element } from "./frame.ts";
import { SEA_STEPS } from "./sea.ts";
import { DEFAULTS, loadSettings, sameSettings, type Settings } from "./settings.ts";
import { fetchTides, loadTable, nextIndex, saveTable, StationError, type Table } from "./tides.ts";
import { noteView, PAGES, tideView } from "./views.ts";

const APP = manifest.id;

/** One step of the swell; the text is only re-sent when it changes. */
const TICK_MS = 1000;

/** Predictions do not change; a refresh only moves the two-day window along. */
const REFRESH_MS = 6 * 3600 * 1000;

/** Wait after a failed request, growing with each failure in a row. */
const BACKOFF_MS = [60_000, 120_000, 300_000, 900_000];

/** Never ask again sooner than this after an answer. */
const SETTLE_MS = 600_000;

/** How often a changed station or unit is picked up. */
const SETTINGS_MS = 60_000;

type Trouble = "none" | "offline" | "station";

function main(): void {
  const screen = new Screen();

  let settings: Settings = DEFAULTS;
  let table: Table | null = null;
  let trouble: Trouble = "none";

  let page = 0;
  let step = 0;
  let stopped = false;

  /** Settings were read once; nothing is fetched for a station the user did not choose. */
  let ready = false;
  let fetching = false;
  let fetchedAt = 0;
  let retryAt = 0;
  let failures = 0;
  let readingSettings = false;
  let settingsAt = 0;

  const report = (what: string, err: unknown) =>
    console.error(`${APP}: ${what}: ${err instanceof Error ? err.message : String(err)}`);

  function apply(next: Settings): void {
    settings = next;
    table = loadTable(next.station, next.metric);
    trouble = "none";
    fetchedAt = 0;
    retryAt = 0;
    failures = 0;
  }

  async function readSettings(now: number): Promise<void> {
    readingSettings = true;
    settingsAt = now;
    try {
      const next = await loadSettings();
      if (!ready) {
        apply(next ?? DEFAULTS);
        ready = true;
      } else if (next && !sameSettings(next, settings)) {
        apply(next);
      }
    } finally {
      readingSettings = false;
    }
  }

  async function refresh(now: number): Promise<void> {
    fetching = true;
    const asked = settings;
    try {
      const fresh = await fetchTides(asked.station, asked.metric, now);
      // The answer to a question the settings no longer ask is dropped.
      if (asked !== settings) return;

      table = fresh;
      trouble = "none";
      failures = 0;
      fetchedAt = now;
      retryAt = now + SETTLE_MS;
      saveTable(fresh);
    } catch (err) {
      report("tides", err);
      if (asked !== settings) return;

      retryAt = now + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
      failures += 1;
      trouble = err instanceof StationError ? "station" : "offline";
    } finally {
      fetching = false;
    }
  }

  function wanted(now: number): boolean {
    if (!table) return true;
    const i = nextIndex(table.tides, now);
    // Fewer than two tides ahead, or the window is due to move along.
    return i < 0 || i > table.tides.length - 2 || now - fetchedAt > REFRESH_MS;
  }

  function view(now: number): Element[] {
    if (table) {
      const tides = tideView(table, settings, page, step, now);
      if (tides) return tides;
    }
    if (trouble === "station") return noteView("No tide data", `Stn ${settings.station}`, step);
    if (trouble === "offline") return noteView("No signal", "Retrying", step);
    return noteView("Tide Clock", "Loading", step);
  }

  function tick(): void {
    if (stopped) return;
    const now = Date.now();
    step = (step + 1) % SEA_STEPS;

    if (!readingSettings && (!ready || now - settingsAt > SETTINGS_MS)) {
      void readSettings(now).catch((err) => report("settings", err));
    }
    if (ready && !fetching && now >= retryAt && wanted(now)) {
      void refresh(now).catch((err) => report("refresh", err));
    }

    screen.show(view(now));
  }

  tick();
  const timer = setInterval(tick, TICK_MS);

  // Wheel and OK flip between heights and countdowns. Back leaves: once the timer is cleared and the handler detached,
  // only requests already in flight keep the app alive, and they settle without starting more.
  const unbind = listen("input", (event) => {
    if (stopped) return;

    if (event.key === "encoder") {
      page = (page + event.delta + PAGES) % PAGES;
    } else if (event.key === "ok" && event.action === "short") {
      page = (page + 1) % PAGES;
    } else if (event.key === "back" && event.action === "short") {
      stopped = true;
      clearInterval(timer);
      // Not detached from inside the handler itself: the unbind may stop the app on the spot.
      setTimeout(unbind, 0);
      return;
    } else {
      return;
    }

    screen.show(view(Date.now()));
  });
}

main();

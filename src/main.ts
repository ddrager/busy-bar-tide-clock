import manifest from "./appmeta/manifest.json";
import { Screen, type Element } from "./frame.ts";
import { SEA_STEPS } from "./sea.ts";
import { DEFAULTS, loadSettings, sameSettings, type Settings } from "./settings.ts";
import { nearestStation } from "./stations.ts";
import {
  fetchTides,
  loadTable,
  nextIndex,
  queryKey,
  saveTable,
  StationError,
  type Query,
  type Table,
} from "./tides.ts";
import { noteView, PAGES, tideView } from "./views.ts";
import { loadSpot, lookupSpot, saveSpot, type Spot } from "./where.ts";

const APP = manifest.id;

/** One step of the swell; the text is only re-sent when it changes. */
const TICK_MS = 1000;

/** Predictions do not change; a refresh only moves the two-day window along. */
const REFRESH_MS = 6 * 3600 * 1000;

/** Wait after a failed request, growing with each failure in a row. */
const BACKOFF_MS = [60_000, 120_000, 300_000, 900_000];

/** Never ask again sooner than this after an answer. */
const SETTLE_MS = 600_000;

/** A request with no answer after this long is given up on, so one lost request cannot stop all later ones. */
const GIVE_UP_MS = 120_000;

/** How often a changed station or unit is picked up. */
const SETTINGS_MS = 60_000;

/** A looked-up place is trusted this long before the BUSY Bar is asked again where it is. */
const SPOT_MS = 24 * 3600 * 1000;

/** Wait before asking where the BUSY Bar is again, after a lookup that failed. */
const SPOT_RETRY_MS = 300_000;

/** A NOAA station this near to the place is used; farther out, the Open-Meteo model is the better guide. */
const NEAR_KM = 80;

/** How long the source that was just chosen is named on screen. */
const NOTICE_MS = 6000;

/** Remembers the source that was last announced, so it is named once and not on every launch. */
const SOURCE_KEY = "source";

type Trouble = "none" | "offline" | "station";

type Notice = { top: string; bottom: string; until: number };

function main(): void {
  const screen: Screen = new Screen(() => {
    if (!stopped) screen.show(view(Date.now()));
  });

  let settings: Settings = DEFAULTS;
  /** Where the BUSY Bar was last found to be; only used while the location setting is "Auto". */
  let spot: Spot | null = loadSpot();
  /** What tides to ask for, worked out from the settings and the spot. */
  let target: Query | null = null;
  let table: Table | null = null;
  let trouble: Trouble = "none";
  let notice: Notice | null = null;

  let page = 0;
  let step = 0;
  let stopped = false;

  /** Settings were read once; nothing is fetched before the user's choices are known. */
  let ready = false;
  let readingSettings = false;
  let settingsAt = 0;

  let fetching = false;
  let fetchStarted = 0;
  /** Counts tide requests; an answer to any but the latest is ignored. */
  let asks = 0;
  let fetchedAt = 0;
  let retryAt = 0;
  let failures = 0;

  /** Counts calls of aim(); only the latest may set the target. */
  let aims = 0;
  /** The nearest station is being searched for. */
  let aiming = false;

  let locating = false;
  let locateStarted = 0;
  /** Counts lookups, as `asks` does for tides. */
  let lookups = 0;
  /** A lookup was tried since launch, whatever came of it. */
  let lookedUp = false;
  let locateRetryAt = 0;

  const report = (what: string, err: unknown) =>
    console.error(`${APP}: ${what}: ${err instanceof Error ? err.message : String(err)}`);

  /** The place is looked up only when the user gave neither a station nor a place. */
  const auto = () => !settings.station && !settings.place;

  /** Names a source the app chose by itself, the first time it is chosen. */
  function announce(next: Query, now: number): void {
    if (settings.station || !next.place) return;

    const key = queryKey(next);
    try {
      if (localStorage.getItem(SOURCE_KEY) === key) return;
      localStorage.setItem(SOURCE_KEY, key);
    } catch {
      // Without the store the source is named on every launch, which is no harm.
    }

    notice = {
      top: (settings.place ? "" : spot?.name.slice(0, 16)) || "Your location",
      bottom: next.station ? `NOAA ${next.station}` : "Open-Meteo",
      until: now + NOTICE_MS,
    };
  }

  /**
   * Works out what to ask for. A change of target drops the table and starts over. Finding the
   * nearest station takes a moment, so a later call overtakes one still at work.
   */
  async function aim(now: number): Promise<void> {
    const run = ++aims;
    const place = settings.place ?? (auto() && spot ? { lat: spot.lat, lon: spot.lon } : null);

    let station = settings.station;
    if (!station && place) {
      aiming = true;
      try {
        const near = await nearestStation(place.lat, place.lon, NEAR_KM);
        if (run !== aims) return;
        if (near) station = near.id;
      } finally {
        if (run === aims) aiming = false;
      }
    }

    const next: Query = { station, place, metric: settings.metric };
    if (target && queryKey(next) === queryKey(target)) return;

    target = next;
    table = loadTable(next);
    trouble = "none";
    fetchedAt = 0;
    retryAt = 0;
    failures = 0;
    announce(next, now);
  }

  async function readSettings(now: number): Promise<void> {
    readingSettings = true;
    settingsAt = now;
    try {
      const next = await loadSettings();
      if (!ready) {
        settings = next ?? DEFAULTS;
        ready = true;
        await aim(now);
      } else if (next && !sameSettings(next, settings)) {
        settings = next;
        await aim(now);
      }
    } finally {
      readingSettings = false;
    }
  }

  async function locate(now: number): Promise<void> {
    locating = true;
    locateStarted = now;
    const lookup = ++lookups;
    try {
      const found = await lookupSpot(now);
      if (lookup !== lookups) return;

      spot = found;
      saveSpot(found);
      await aim(now);
    } catch (err) {
      report("location", err);
      if (lookup === lookups) locateRetryAt = now + SPOT_RETRY_MS;
    } finally {
      if (lookup === lookups) {
        locating = false;
        lookedUp = true;
      }
    }
  }

  async function refresh(now: number, asked: Query): Promise<void> {
    fetching = true;
    fetchStarted = now;
    const ask = ++asks;
    try {
      const fresh = await fetchTides(asked, now);
      // The answer to a question that is no longer asked, or to a request given up on, is dropped.
      if (asked !== target || ask !== asks) return;

      table = fresh;
      trouble = "none";
      failures = 0;
      fetchedAt = now;
      retryAt = now + SETTLE_MS;
      saveTable(fresh);
    } catch (err) {
      report("tides", err);
      if (asked !== target || ask !== asks) return;

      retryAt = now + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
      failures += 1;
      trouble = err instanceof StationError ? "station" : "offline";
    } finally {
      if (ask === asks) fetching = false;
    }
  }

  /** A tide request that never settled counts as a failure. */
  function giveUp(now: number): void {
    asks += 1;
    fetching = false;
    retryAt = now + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
    failures += 1;
    trouble = "offline";
  }

  function wanted(now: number): boolean {
    if (!table) return true;
    const i = nextIndex(table.tides, now);
    // Fewer than two tides ahead, or the window is due to move along.
    return i < 0 || i > table.tides.length - 2 || now - fetchedAt > REFRESH_MS;
  }

  function view(now: number): Element[] {
    if (notice) {
      if (now < notice.until) return noteView(notice.top, notice.bottom, step);
      notice = null;
    }
    if (table) {
      const tides = tideView(table, settings, page, step, now);
      if (tides) return tides;
    }
    if (!ready) return noteView("Tide Clock", "Loading", step);
    if (!target || (!target.station && !target.place)) {
      // Nothing to ask for yet: still finding the place, or it could not be found.
      const waiting = aiming || (auto() && !lookedUp && !spot);
      return waiting ? noteView("Tide Clock", "Locating", step) : noteView("Pick a location", "in settings", step);
    }
    if (trouble === "station") {
      return noteView("No tide data", target.station ? `Stn ${target.station}` : "at this place", step);
    }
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

    if (locating && now - locateStarted > GIVE_UP_MS) {
      lookups += 1;
      locating = false;
      lookedUp = true;
      locateRetryAt = now + SPOT_RETRY_MS;
    }
    if (ready && auto() && !locating && now >= locateRetryAt && (!spot || now - spot.at > SPOT_MS)) {
      void locate(now).catch((err) => report("locate", err));
    }

    if (fetching && now - fetchStarted > GIVE_UP_MS) giveUp(now);
    if (target && (target.station || target.place) && !fetching && now >= retryAt && wanted(now)) {
      void refresh(now, target).catch((err) => report("refresh", err));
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

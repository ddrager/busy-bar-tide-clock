// Runs the built app in Node against a fake BUSY Bar and fake tide services.
//
//   npm test
//
// Each scenario runs in its own process: the app is one long-lived script. The fake clock starts
// at a fixed instant, the services (NOAA, Open-Meteo, BUSY's location lookup) answer from canned
// data, and the test reads what the app drew.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const T0 = Date.UTC(2026, 11, 14, 21, 45);
const HOUR = 3600_000;

const AUTO = { mode: "auto", name: "Auto" };
const at = (name, lat, lon) => ({ mode: "fixed", name, lat, lon });

const SCENARIOS = {
  "first run: Auto finds the nearest NOAA station": {
    values: { station: "", location: AUTO, units: "feet", clock: "12h" },
    busy: { name: "Anacortes", latitude: 48.5, longitude: -122.6 },
    noaa: "ok",
    expect: (r) => r.has("Anacortes") && r.has("NOAA 9448794") && r.station === "9448794" && r.asked("busy") === 1,
    later: (r) => r.has("3:16p") && r.has("6.8ft") && !r.text.includes("~") && r.asked("meteo") === 0 && r.cached,
  },
  "first run: Auto far from any NOAA station uses Open-Meteo": {
    values: { station: "", location: AUTO, units: "meters", clock: "24h" },
    busy: { name: "Brest", latitude: 48.38, longitude: -4.49 },
    meteo: "ok",
    expect: (r) => r.has("Brest") && r.has("Open-Meteo") && r.asked("noaa") === 0,
    later: (r) => r.text.some((t) => /^~\d\d:\d\d$/.test(t)) && r.text.some((t) => /^-?\d\.\dm$/.test(t)),
  },
  "first run: lookup refused asks for a location": {
    values: { station: "", location: AUTO },
    expect: (r) => r.has("Pick a location") && r.has("in settings") && r.asked("busy") === 1 && r.asked("noaa") + r.asked("meteo") === 0,
  },
  "settings unreadable: defaults to Auto": {
    values: null,
    busy: { name: "Anacortes", latitude: 48.5, longitude: -122.6 },
    noaa: "ok",
    expect: (r) => r.has("NOAA 9448794"),
    later: (r) => r.has("3:16p"),
  },
  "picked place near a station: NOAA, no lookup": {
    values: { station: "", location: at("Seattle", 47.6026, -122.3393), units: "feet", clock: "12h" },
    noaa: "ok",
    expect: (r) => r.has("Your location") && r.has("NOAA 9447130") && r.station === "9447130" && r.asked("busy") === 0,
    later: (r) => r.has("3:16p"),
  },
  "picked place abroad: Open-Meteo": {
    values: { station: "", location: at("Sydney", -33.85, 151.23), units: "feet", clock: "12h" },
    meteo: "ok",
    expect: (r) => r.has("Open-Meteo") && r.asked("noaa") === 0 && r.asked("busy") === 0,
    later: (r) => r.text.some((t) => t.startsWith("~")),
  },
  "station ID set: that station, no lookup, no notice": {
    values: { station: "9447130", location: AUTO, units: "feet", clock: "12h" },
    noaa: "ok",
    expect: (r) => r.has("3:16p") && r.has("6.8ft") && r.station === "9447130" && r.asked("busy") === 0 && r.asked("meteo") === 0,
  },
  "NOAA has no data for the nearest station: Open-Meteo backup": {
    values: { station: "", location: at("La Push", 47.913, -124.637), units: "feet", clock: "12h" },
    noaa: "empty",
    meteo: "ok",
    expect: (r) => r.asked("noaa") === 1 && r.asked("meteo") === 1,
    later: (r) => r.text.some((t) => t.startsWith("~")),
  },
  "Open-Meteo has no sea here": {
    values: { station: "", location: at("Lyon", 45.76, 4.84) },
    meteo: "nulls",
    later: (r) => r.has("No tide data") && r.has("at this place"),
  },
  "unknown station": {
    values: { station: "1234567", location: AUTO },
    noaa: "empty",
    expect: (r) => r.has("No tide data") && r.has("Stn 1234567") && r.asked("meteo") === 0,
  },
  "offline, nothing cached": {
    values: { station: "9447130", location: AUTO },
    noaa: "down",
    expect: (r) => r.has("No signal") && r.draws > 2,
  },
  "offline, station set, cached table": {
    values: { station: "9447130", location: AUTO, units: "feet", clock: "12h" },
    noaa: "down",
    cache: "9447130||ft",
    expect: (r) => r.has("3:16p") && r.has("6.8ft"),
  },
  "offline on Auto: remembered place and cached table": {
    values: { station: "", location: AUTO, units: "feet", clock: "12h" },
    noaa: "down",
    cache: "9448794|48.5000,-122.6000|ft",
    where: { lat: 48.5, lon: -122.6, name: "Anacortes", at: T0 - 30 * HOUR },
    source: "9448794|48.5000,-122.6000|ft",
    expect: (r) => r.has("3:16p") && r.has("6.8ft") && r.asked("busy") === 1,
  },
  "screen held by a call at launch: draws once it is free": {
    values: { station: "9447130", location: AUTO, units: "feet", clock: "12h" },
    noaa: "ok",
    heldFor: 5000,
    later: (r) => r.has("3:16p") && r.has("6.8ft"),
  },
  "OK flips to countdowns, a stuck draw catches up": {
    values: { station: "9447130", location: AUTO },
    noaa: "ok",
    press: true,
    slowDraw: 1500,
    expect: (r) => r.has("High") && r.has("Low") && r.has("1h31m"),
  },
};

if (process.argv[2] === "--run") {
  await run(SCENARIOS[process.argv[3]], process.argv[4]);
} else {
  const root = join(fileURLToPath(import.meta.url), "..", "..");
  const out = mkdtempSync(join(tmpdir(), "tide-clock-"));
  let failed = 0;
  try {
    execFileSync("npx", ["busy-cli", "build", "--bundle", "--no-minify", "--emit", "dir", "--out", out], { cwd: root, stdio: "pipe" });
    const id = JSON.parse(readFileSync(join(root, "src/appmeta/manifest.json"), "utf8")).id;
    const main = join(out, id, "scripts", "main.js");

    failed += check("turns() finds the top of a sampled tide within 3 minutes", await turnsCheck(main));
    for (const name of Object.keys(SCENARIOS)) {
      const res = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--run", name, main], { encoding: "utf8", timeout: 30_000 });
      const ok = res.status === 0;
      failed += check(name, ok, ok ? "" : (res.stdout + res.stderr).trim().split("\n").slice(-6).join("\n    "));
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
}

function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `\n    ${detail}` : ""}`);
  return ok ? 0 : 1;
}

/** The same search the app runs, on a known curve: a 12.42 h tide peaking 17 minutes past an hour. */
async function turnsCheck(main) {
  const src = readFileSync(main, "utf8");
  const body = src.slice(src.indexOf("function turns("));
  const fn = new Function(`const MAX_TIDES = 16; ${body.slice(0, body.indexOf("\nasync function"))}; return turns;`)();
  const peak = 5 * 3600 + 17 * 60;
  const time = [], level = [];
  for (let i = 0; i < 12; i++) { time.push(i * 3600); level.push(Math.cos((2 * Math.PI * (i * 3600 - peak)) / (12.42 * 3600))); }
  const found = fn(time, level, 1).find((t) => t.high);
  return !!found && Math.abs(found.t / 1000 - peak) < 180 && Math.abs(found.h - 1) < 0.02;
}

async function run(sc, main) {
  const noaaStamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  // Turns at −4h45, +1h31 (low 6.8), +5h45 (high 8.2), +12h24, +19h48, counted from the fake now.
  const NOAA = { predictions: [[-4.75, "11.983", "H"], [1.5167, "6.768", "L"], [5.75, "8.209", "H"], [12.4, "0.825", "L"], [19.8, "11.949", "H"]]
    .map(([h, v, type]) => ({ t: noaaStamp(T0 + h * HOUR), v, type })) };
  const hours = Array.from({ length: 96 }, (_, i) => Math.floor(T0 / HOUR) * 3600 + (i - 30) * 3600);
  const METEO = { hourly: { time: hours, sea_level_height_msl: hours.map((t) => (sc.meteo === "nulls" ? null : 1.4 * Math.sin((2 * Math.PI * t) / (12.42 * 3600)))) } };

  const store = {};
  if (sc.cache) {
    store.tides = JSON.stringify({ k: sc.cache, a: 0, e: NOAA.predictions.map((p) => [Date.parse(p.t.replace(" ", "T") + "Z") / 60000, Math.round(p.v * 100), p.type === "H" ? 1 : 0]) });
  }
  const screen = new Map();
  if (sc.where) store.where = JSON.stringify(sc.where);
  if (sc.source) store.source = sc.source;
  const asked = { noaa: 0, meteo: 0, busy: 0 };
  let station = "";
  let draws = 0, handler = null;

  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  globalThis.listen = (_type, h) => { handler = h; return () => { handler = null; }; };
  const began = Date.now(), realNow = Date.now;
  Date.now = () => T0 + (realNow() - began);
  // The device shows local time; pin the zone so the expected clock text holds anywhere.
  process.env.TZ = "America/Los_Angeles";

  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    const method = (typeof input === "string" ? init?.method : input.method) ?? "GET";
    const body = typeof input === "string" ? init?.body : await input.clone().text();
    if (url.includes("noaa.gov")) {
      asked.noaa++;
      station = new URL(url).searchParams.get("station");
      if (sc.noaa === "down") throw new TypeError("network down");
      return sc.noaa === "ok" ? json(NOAA) : json({ error: { message: "No Predictions data was found." } }, 400);
    }
    if (url.includes("open-meteo.com")) {
      asked.meteo++;
      if (!sc.meteo) throw new TypeError("network down");
      return json(METEO);
    }
    if (url.includes("apps-api.busy.app")) {
      asked.busy++;
      if (!init?.dispatcher?.connect?.useDeviceKey) return json({ error: { message: "unsigned" } }, 403);
      return sc.busy ? json({ location: { ...sc.busy, source: "geoip" }, current: {}, hourly: [], daily: [] }) : json({ error: { message: "forbidden" } }, 403);
    }
    if (url.includes("/api/version")) return json({ api_semver: "29.1.0" });
    if (url.includes("/api/apps/settings")) return sc.values ? json({ version: 3, values: sc.values }) : json({ error: "x" }, 500);
    if (url.includes("/api/display/draw")) {
      const held = sc.heldFor && realNow() - began < sc.heldFor;
      if (method === "DELETE") {
        // As the firmware does: clearing an app that has nothing on screen is an error.
        if (screen.size === 0) return json({ error: "this application_name is currently not displaying anything" }, 400);
        const ids = new URL(url).searchParams.getAll("element_ids");
        if (ids.length === 0) screen.clear();
        for (const id of ids.flatMap((s) => s.split(","))) screen.delete(id);
        return json({ result: "OK" });
      }
      if (held) return json({ error: "Not drawn due to low priority" }, 409);
      draws++;
      if (sc.slowDraw && draws % 3 === 0) await new Promise((r) => setTimeout(r, sc.slowDraw));
      for (const e of JSON.parse(body).elements) screen.set(e.id, e);
      return json({ result: "OK" });
    }
    return json({ result: "OK" });
  };

  process.on("unhandledRejection", (e) => { console.log("unhandled rejection:", e); process.exit(2); });
  await import(pathToFileURL(main).href);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(3300);
  if (sc.press) { handler({ key: "ok", action: "short" }); await sleep(2600); }

  const read = () => {
    const text = [...screen.values()].filter((e) => e.type === "text").map((e) => e.text);
    return { text, draws, station, cached: "tides" in store, has: (t) => text.includes(t), asked: (k) => asked[k] };
  };
  const passes = (predicate) => {
    const result = read();
    const good = screen.has("wave") && screen.has("deep") && !!predicate(result);
    if (!good) console.log("drew:", JSON.stringify(result.text), "asked:", JSON.stringify(asked), "station:", station);
    return good;
  };

  let ok = !sc.expect || passes(sc.expect);
  if (sc.heldFor && screen.size !== 0) ok = false;
  if (ok && sc.later) {
    // Past the notice that names a newly chosen source.
    await sleep(6500);
    ok = passes(sc.later);
  }

  handler?.({ key: "back", action: "short" });
  await sleep(300);
  process.exit(ok ? 0 : 1);
}

// Runs the built app in Node against a fake BUSY Bar and fake tide services.
//
//   npm test
//
// Each scenario runs in its own process: the app is one long-lived script. The fake clock starts
// at a fixed instant, the services answer from canned data, and the test reads what the app drew.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const T0 = Date.UTC(2026, 11, 14, 21, 45);
const HOUR = 3600_000;

const SCENARIOS = {
  "NOAA station": {
    values: { station: "9447130", units: "feet", clock: "12h" },
    noaa: "ok",
    expect: (r) => r.has("3:16p") && r.has("6.8ft") && !r.text.includes("~") && r.asked("noaa") === 1 && r.asked("meteo") === 0 && r.cached,
  },
  "NOAA has no data, Open-Meteo backup": {
    values: { station: "9447130", location: { mode: "fixed", name: "X", lat: 48.38, lon: -4.49 }, units: "meters", clock: "24h" },
    noaa: "empty",
    meteo: "ok",
    expect: (r) => r.text.some((t) => /^~\d\d:\d\d$/.test(t)) && r.text.some((t) => /^-?\d\.\dm$/.test(t)) && r.asked("meteo") === 1,
  },
  "no station, Open-Meteo only": {
    values: { station: "", location: { mode: "fixed", name: "X", lat: -33.85, lon: 151.23 }, units: "feet", clock: "12h" },
    meteo: "ok",
    expect: (r) => r.text.some((t) => t.startsWith("~")) && r.asked("noaa") === 0,
  },
  "Open-Meteo has no sea here": {
    values: { station: "", location: { mode: "fixed", name: "X", lat: 47.6, lon: -122.33 } },
    meteo: "nulls",
    expect: (r) => r.has("No tide data") && r.has("at this place"),
  },
  "unknown station, no backup": {
    values: { station: "1234567", location: { mode: "auto", name: "Auto" } },
    noaa: "empty",
    expect: (r) => r.has("No tide data") && r.has("Stn 1234567") && r.asked("meteo") === 0,
  },
  "nothing set": {
    values: { station: "" },
    expect: (r) => r.has("Set station") && r.asked("noaa") + r.asked("meteo") === 0,
  },
  "offline, nothing cached": {
    values: { station: "9447130" },
    noaa: "down",
    expect: (r) => r.has("No signal") && r.draws > 2,
  },
  "offline, cached table": {
    values: { station: "9447130", units: "feet", clock: "12h" },
    noaa: "down",
    cache: true,
    expect: (r) => r.has("3:16p") && r.has("6.8ft"),
  },
  "settings unreadable": {
    values: null,
    noaa: "ok",
    expect: (r) => r.has("3:16p"),
  },
  "OK flips to countdowns, a stuck draw catches up": {
    values: { station: "9447130" },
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
    store.tides = JSON.stringify({ k: "9447130||ft", a: 0, e: NOAA.predictions.map((p) => [Date.parse(p.t.replace(" ", "T") + "Z") / 60000, Math.round(p.v * 100), p.type === "H" ? 1 : 0]) });
  }
  const screen = new Map();
  const asked = { noaa: 0, meteo: 0 };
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
      if (sc.noaa === "down") throw new TypeError("network down");
      return sc.noaa === "ok" ? json(NOAA) : json({ error: { message: "No Predictions data was found." } }, 400);
    }
    if (url.includes("open-meteo.com")) {
      asked.meteo++;
      if (!sc.meteo) throw new TypeError("network down");
      return json(METEO);
    }
    if (url.includes("/api/version")) return json({ api_semver: "29.1.0" });
    if (url.includes("/api/apps/settings")) return sc.values ? json({ version: 2, values: sc.values }) : json({ error: "x" }, 500);
    if (url.includes("/api/display/draw")) {
      if (method === "DELETE") {
        const ids = new URL(url).searchParams.getAll("element_ids");
        if (ids.length === 0) screen.clear();
        for (const id of ids.flatMap((s) => s.split(","))) screen.delete(id);
        return json({ result: "OK" });
      }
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

  const text = [...screen.values()].filter((e) => e.type === "text").map((e) => e.text);
  const result = { text, draws, cached: "tides" in store, has: (t) => text.includes(t), asked: (k) => asked[k] };
  const ok = screen.has("wave") && screen.has("deep") && !!sc.expect(result);
  if (!ok) console.log("drew:", JSON.stringify(text), "asked:", JSON.stringify(asked));

  handler?.({ key: "back", action: "short" });
  await sleep(300);
  process.exit(ok ? 0 : 1);
}

# Engineering notes

Problems hit while building Tide Clock for the BUSY Bar, what was measured, and what fixed them.
Written as raw material for a write-up. Numbers are from one BUSY Bar on firmware 1.6.2
(API 29.1.0), December 2026.

## The constraints

- The app is JavaScript on a microcontroller: a 72×16 LED screen, a default heap of 128 KiB, and an
  interpreter slow enough that decoding one 10-character record takes about a millisecond.
- Everything the app does to the device is an HTTP request to the device's own web server on
  `localhost`, including every frame it draws.
- The catalog wants an app that works with no network and never takes the device down.

## 1. Zero-setup location

**Problem.** A tide clock is useless until it knows where it is, and the first version started
every user on Seattle. The goal was tides for the right place on first launch, with no settings.

**What does not work.**

- *The time zone.* It is a band about a thousand kilometres wide with no latitude, and tides are
  set by the coast, not the longitude. On 14 December Seattle had a low tide at 3:16 pm; La Push,
  150 km away in the same zone, had its low around 9:24 pm. The device's zone setting is also a
  city name the user picked, not a position: this Bar said "Inland Empire" while sitting in
  Anacortes, Washington.
- *The device API.* It exposes the time zone and nothing about position. The settings field of
  type `geolocation` has an "Auto" mode, but the value the app receives in that mode is just
  `{ "mode": "auto" }`, with no coordinates.

**What works.** BUSY's own Weather app resolves "Auto" on the server: it asks the BUSY apps backend
for a forecast without giving a place, and the backend places the device by its IP address and
returns the place it used. Tide Clock makes the same request and reads only the `location` block:

```
GET https://apps-api.busy.app/weather/v1/forecast
fetch(url, { dispatcher: { connect: { useDeviceKey: true } } })

→ { "location": { "latitude": 48.5, "longitude": -122.6, "name": "Anacortes", "source": "geoip" }, … }
```

`useDeviceKey` is a BUSY extension of `fetch()` that authorises the request with the device's own
key. Measured from a third-party app ID: signed, HTTP 200 and a 2.9 KB reply in about 2 seconds;
unsigned, HTTP 403.

**Caveats.** This is not a documented API for third-party apps; it was found by reading the
Weather app's source. It is a weather endpoint used for its side effect. It is city-level. So the
code in `src/where.ts` treats every failure as normal: the app then shows "Pick a location / in
settings". The place is cached on the device and looked up at most once a day, and never when the
user has picked a place or a station. Whether BUSY is happy with this use is an open question.

## 2. From a place to a tide station: 2 MB into 35 KB

**Problem.** NOAA has no "nearest station" query. Its list of stations with tide predictions is one
2,042,754-byte JSON file of 3,502 stations, and the latitude/longitude/radius parameters are
ignored. The app cannot parse 2 MB in a 128 KiB heap.

**Fix.** Ship the list inside the app, packed. `tools/build-stations.mjs` turns each station into
10 characters of a single string (`src/stationData.ts`):

| Field | Characters | Encoding |
| --- | --- | --- |
| Station ID | 4 | 7-digit IDs as the number itself; IDs such as `TWC0389` as 10,000,000 + prefix × 10,000 + digits, with three known prefixes |
| Latitude | 3 | (lat + 90) × 1000, about 110 m |
| Longitude | 3 | (lon + 180) × 500, about 220 m at the equator |

Each number is written in base 64 with a URL-safe alphabet, so the whole table is plain ASCII and
`charCodeAt` is all that is needed to read it. 3,502 stations make 35,020 characters: a 58-fold
reduction, with no names. The station ID is all NOAA's prediction API needs.

## 3. Searching the table without freezing the device

**Problem.** The first search read all 3,502 records in one loop. On the device that took
**4,281 ms**, about 1.2 ms per station. JavaScript on the Bar is single-threaded and shares the
processor with the web server, so for those four seconds nothing else in the app ran. A draw
request already in flight hit its 3-second timeout, and the timeout path of the client library
throws on this runtime (`TypeError: Expected a function`, reported as uncaught).

**Fix.** Two changes in `src/stations.ts`:

1. *Read less.* The app only wants a station within 80 km, so only a band of latitude 1.44° tall
   can matter. The table is sorted south to north at build time, and two bisections (12 probes
   each) find the band. Even the busiest latitudes put about 290 stations in a band, not 3,502. Inside the band a station
   is dropped on its longitude alone before its latitude is decoded.
2. *Give the processor back.* The band is read 30 stations at a time with a 20 ms pause between
   batches, so no stretch of work is longer than a few tens of milliseconds.

Measured on the device for Anacortes: **183 ms**, from 4,281 ms.

The search became asynchronous, so the caller (`aim()` in `src/main.ts`) counts its calls and lets a
later one overtake one still running, the same pattern the tide and location requests use.

## 4. The crash: an app that restarted the whole device

**Symptom.** About 9 seconds after launch the Bar rebooted. There was no error on screen and no log,
because the log buffer lives in memory and went with the reboot. The only evidence was the uptime
counter: `GET /api/status/system` said 27 seconds on a device nobody had restarted.

**Cause.** The first build with the station table ran in the default 128 KiB heap. The scripts
had grown from about 43 KB to 79 KB, 35 KB of it one string literal. With `heap_size_kib` raised to 256
in the app manifest, the same moment produced a JavaScript exception instead of a reboot. So the
likely chain is: the 4-second search (section 3) made a request time out, the error path needed
memory that was not there, and running out of heap takes the device down rather than the app.
The freeze and the memory limit were fixed together and not separated by experiment.

**Lessons.** On this device a memory bug in an app is a reliability bug in the product. Uptime is
a cheap crash detector for a test script. And `heap_size_kib` exists (1 to 512); the default is a
starting point.

## 5. Debugging a device whose screen is taken

Mid-investigation the Bar was showing "ON CALL", a status drawn by something else at a higher
priority, so the app's output could not be seen. What still worked:

- **The device log.** `POST /api/log_dump` writes the in-memory log to `/ext/log.txt`, and
  `GET /api/storage/read?path=/ext/log.txt` reads it. `console.error` from an app appears there,
  tagged with the app ID; `console.log` did not show up.
- **A tracing build.** A throwaway build with a few `console.error` lines gave the whole first-run
  timeline from the log alone:

  ```
  +2.3 s  start
  +5.4 s  spot Anacortes 48.50,-122.60 after 1965ms
  +5.6 s  target station=9448794 search=183ms
  +7.2 s  tides 10 approx=false after 848ms
  ```
- **The HTTP log.** The device logs failed requests from `127.0.0.1`, which showed the app's own
  `DELETE /api/display/draw` answered 400 once a second.

What did not work: writing a file from the app through the storage API, and reading app output
from the screen while another display held it.

## 6. When the screen belongs to someone else

**Problem.** Display elements have a priority. While a call status holds the screen, the device
answers an app's draw with `409 Not drawn due to low priority`. Tide Clock treated a failed draw as
"the screen is in an unknown state" and cleared its elements before the next frame. But clearing
an app that has nothing on screen is itself an error (`400 this application_name is currently not
displaying anything`), and the clear came before the draw. So after one refused draw the app could
never draw again, even once the screen was free. It also logged an error every second.

**Fix** (`src/frame.ts`). Clearing is best effort and a refusal no longer stops the draw. After a
failed draw the app waits 3 seconds before the next try, and logs the first failure only.

**Test.** `tools/selftest.mjs` has a fake device that refuses draws for the first 5 seconds and
answers the clear the way the firmware does; the app must have tides on screen afterwards. Recovery
after a real call has not been observed on hardware yet.

## 7. Choosing the source, and saying so

- A NOAA station within 80 km: its predictions. They are exact for that station.
- Otherwise: Open-Meteo's marine model for the place. It is keyless and global, but approximate.
  Checked against NOAA on 14 December, its high and low tides were off by 34 minutes on average at
  La Push and 61 minutes at San Francisco (worst 80), and it had no data at all inside Puget Sound.
  Its times are shown with a `~`.
- If NOAA has no answer for the station, Open-Meteo is the backup.

Because the app chooses by itself, it says what it chose: the first time a source is picked the
screen shows, for six seconds, the place and the source ("Anacortes" over "NOAA 9448794"). The
choice is remembered so the notice appears once, not on every launch.

Open-Meteo gives hourly sea levels, not tide times. `turns()` in `src/tides.ts` finds each sample
that is higher or lower than both neighbours and moves it to the vertex of the parabola through
the three; on a synthetic 12.42-hour tide that lands within 3 minutes of the true peak.

## 8. Smaller things worth a line

- **A firmware stall that looked like an app bug.** With Wi-Fi disconnected (and, it turned out, the
  Wi-Fi settings screen open, so probably scanning), the device's HTTP API stalled for 2.5 to 3 seconds about every 5.6 seconds, with the
  app stopped. A timer inside the app never ran late; only its draw requests did. `tools/monitor.mjs`
  is the script that measured it.
- **Drawing by difference.** A frame is sent as the elements that changed, one request in flight
  at a time; a turn of the wheel during a request is drawn as soon as the request settles.
- **The sea.** Only the 5 rows the surface moves through are a bitmap, rebuilt each second. The
  deep water under it is one gradient rectangle sent once.
- **Requests that never answer.** Tide and location requests are given up on after two minutes by
  a counter, since the runtime's `fetch()` offers no timeout that can be relied on.

## Timeline of the first run, as shipped

| Time after launch | What happens |
| --- | --- |
| 2.3 s | Scripts loaded; the sea is drawn with "Tide Clock / Locating" |
| 5.4 s | The BUSY backend answers with the place |
| 5.6 s | The nearest station is found |
| 5.6–11.6 s | "Anacortes / NOAA 9448794" is shown, on the first run only |
| 7.2 s | Tide predictions arrive, behind the notice |
| 11.6 s | Tides are on screen; on later launches, as soon as they arrive |

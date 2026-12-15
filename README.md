# Tide Clock

The next high and low tides on your BUSY Bar, written above and below a sea that rolls across the screen and rises and falls with the real one.

![Tide Clock overview](screenshots/front-1@8x.png)

![Tide Clock countdowns](screenshots/front-2@8x.png)

- **The sea**: a swell rolls across the whole screen, and its surface rides higher or lower with the real tide.
- **High above, low below**: the next high tide is written in the sky over the water and the next low tide in the deep under it, each with its time and height. Whichever comes first is brighter.
- **Countdowns**: turn the wheel or press OK to see how long until each.
- **Works offline**: the last predictions are kept on the device, so the app still shows tides when it starts without Wi-Fi.

Heights are shown in feet or meters and times in the BUSY Bar's time zone. Not for navigation.

## Where the tides come from

| Source | Covers | Quality |
| --- | --- | --- |
| [NOAA CO-OPS](https://api.tidesandcurrents.noaa.gov/api/prod/) | Tide stations in the United States and its territories | Official station predictions. Heights are above mean lower low water (MLLW). |
| [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) | Any place on an open coast, worldwide | Approximate. Times are marked `~` and can be most of an hour out; heights are above mean sea level, so low tides are negative. Sheltered waters such as Puget Sound have no data. |

### Which one is used

With nothing set up, the app finds the BUSY Bar's rough location, then picks the source:

1. If a NOAA station is within 80 km (50 miles), its predictions are used.
2. Otherwise Open-Meteo is asked for that place.
3. If NOAA has no answer for the station, Open-Meteo is the backup.

When the source is chosen for the first time, the screen names it for a few seconds, for example "Anacortes" over "NOAA 9448794".

The location comes from the BUSY apps backend, which places the device by its internet address: the same lookup as the "Auto" location in BUSY's Weather app. It is city-level, so it can pick the wrong stretch of coast; pick a place or enter a station ID in the settings to override it. If the lookup is not available, the app asks for a location instead. The place is remembered on the device and looked up again at most once a day.

Open-Meteo's tides come from the MeteoFrance SMOC model (Copernicus Marine) on an 8 km grid. Its free API is for non-commercial use; its site has the terms.

### What the app sends

- To the BUSY apps backend, when the location is "Auto" and no station ID is set: one request signed with the device key, which reveals the device's internet address, as any request does.
- To NOAA: the station ID.
- To Open-Meteo, when it is used: the coordinates of the place.

It collects and sends nothing else.

## Settings

| Setting | Description |
| --- | --- |
| Location | "Auto" finds the BUSY Bar by its internet address. Pick a place to show tides somewhere else, or to correct a wrong guess. |
| NOAA station ID (optional) | To use one particular US station, e.g. `9447130` for Seattle. Find yours on the [NOAA station map](https://tidesandcurrents.noaa.gov/map/index.html?type=TidePredictions); the ID is the number in the station's name and URL. Leave empty to use the nearest. |
| Height units | Feet or meters. |
| Time format | 12-hour (`5:00p`) or 24-hour (`17:00`). |

Change them in the BUSY Bar's web interface; the app picks a change up within a minute.

## Controls

| Input | Action |
| --- | --- |
| Wheel, OK | switch between times with heights, and countdowns |
| Back | quit |

## Tests

`npm test` builds the app and runs it in Node against a fake BUSY Bar and fake services: the first run on Auto, both tide sources, the backup, a refused location lookup, bad stations, and starting offline with and without cached tides. `node tools/build-stations.mjs` rebuilds the table of NOAA stations the app searches. `node tools/monitor.mjs` watches the app on a real BUSY Bar for stalls.

## Screenshots

`npm run screenshot -- --addr <host>` saves what is on the BUSY Bar's front screen to `screenshots/front-1.png` at 72×16, the size the Apps Catalog asks for, with an `@8x` copy for this README. See `tools/screenshot.mjs` for the options.

## Publishing

`catalog/manifest.yml` is the file for the [Apps Catalog](https://github.com/busy-app/busy-apps-catalog) pull request; `PUBLISHING.md` lists the steps.

## Support

Enjoy this app? Support its development by donating to: https://ko-fi.com/matteralpha

## License

[MIT](./LICENSE)

## Getting started

```sh
npm install
npm run build         # build the app into dist/io.github.ddrager.tide-clock.tgz
npm run app:install   # install it on the BUSY Bar connected over USB
npm run app:run       # launch the installed app
```

The app's id is `io.github.ddrager.tide-clock`, set in `src/appmeta/manifest.json`. An id is `<namespace>.<app>`, at most 32 characters, made of Latin letters, digits, underscores, dashes, and dots, and not starting with a dot. If yours still says `app.example`, change it to your own namespace before publishing.

## Layout

`src/` is the app — everything in it is yours to edit.

The entry point is `src/main.ts` (or `src/main.js`). The name is fixed: the build turns it into `scripts/main.js`, the file the BUSY Bar starts. Any imported modules are emitted as separate files alongside it in `scripts/`, unless `npm run build -- --bundle` inlines them.

`src/main.ts` is run from top to bottom, not imported: it starts the app by calling `main()` at the end and must not export anything. Imported modules can use standard exports.

```
my-app/
├── src/                          the app
│   ├── main.ts                   the entry point: function main(), called at the end
│   ├── appmeta/
│   │   ├── manifest.json         id, name, version, api_version
│   │   ├── settings.json         the settings screen — optional
│   │   ├── icon_front_8x8.png    front icon, 8×8 color — optional
│   │   └── icon_back_11x11.png   back icon, 11×11 grayscale — optional
│   ├── images/
│   ├── animations/
│   └── sounds/
├── shared/                       app-level helpers, imported as @shared/*
```

Both icons are optional; without them a default is used.

## Resources

Anything in `src/` that isn't a source file is copied into the package, sorted by what the BUSY Bar can read:

| Extension | Destination |
| --- | --- |
| `.png` `.image` | `images/` |
| `.anim` | `animations/` |
| `.snd` | `sounds/` |
| anything else | `resources/` |

A file in `src/images`, `src/animations` or `src/sounds` keeps its folder as long as the BUSY Bar reads its format.

`images/`, `animations/` and `sounds/` hold only those formats. An image, animation or sound in another format — `.jpg`, `.gif`, `.svg`, `.wav`, `.mp3` and the like — goes to `resources/`, and the build warns that the device cannot read it.

Everything the app draws goes through the layout helpers in `@busy-app/busy-lib`: build a tree out of `row` / `column` / `stack`, hand it to `render()`, and send the result with `device.DisplayDraw()`. The screen is 72×16 pixels.

## Input

`listen("input", handler)` delivers the device keys: `ok`, `start` and `back` with a `press` / `release` / `short` / `long` / `repeat` action, and `encoder` with a `delta` of `1` or `-1`. It returns an unbind function.

Use `short` as the default action for a button press: it fires once, after a normal press and release. `press` fires immediately on key down and is followed by `short`, so handling `press` as a tap can react twice. Use `long` and `repeat` for hold gestures.

## Commands

| Command | Description |
| --- | --- |
| `npm run build` | empties `dist/` and builds the package into `dist/io.github.ddrager.tide-clock.tgz` |
| `npm run build -- --emit dir` | leaves the `io.github.ddrager.tide-clock/` folder instead of the `.tgz` |
| `npm run build -- --emit both` | leaves the folder and the `.tgz` |
| `npm run build -- --out <path>` | builds into `<path>` instead, replacing only this app's package there |
| `npm run build -- --tgz-name <name>` | names the `.tgz`, e.g. `"{id}-{version}.tgz"` |
| `npm run build -- --no-minify` | readable output, for debugging |
| `npm run build -- --bundle` | inlines every module into one `main.js` |
| `npm run build -- --addr <host>` | sets the BUSY Bar address the app connects to, `localhost` by default |
| `npm run typecheck` | type-checks the app |
| `npm run app:install` | installs `dist/io.github.ddrager.tide-clock.tgz` on the BUSY Bar; build it first with `npm run build` |
| `npm run app:uninstall` | removes the app from the BUSY Bar, keeping its settings |
| `npm run app:run` | launches the installed app |
| `npm run app:stop` | quits the running app |

The four `app:` commands talk to the BUSY Bar connected over USB. For a device connected over Wi-Fi, pass `--addr <host>` with its network IP address or hostname, and `--password <password>` if password protection is enabled:

```sh
npm run app:install -- --addr <host>
npm run app:install -- --addr <host> --password <password>
```

## Build output

The package folder is named after the app id:

```
dist/
└── io.github.ddrager.tide-clock/
    ├── appmeta/manifest.json
    ├── scripts/main.js
    └── images/ animations/ sounds/ resources/
```

By default the build packs that folder into `dist/io.github.ddrager.tide-clock.tgz`, with the folder itself at the root of the archive, and removes the folder; `--emit dir` keeps only the folder, `--emit both` keeps both. `--tgz-name` gives the archive another name; `{id}` and `{version}` in it are replaced with the manifest values.

## Releasing

Pushing a git tag matching the manifest `version` (e.g. `0.1.0`) builds the app and attaches `io.github.ddrager.tide-clock-<version>.tgz` to a GitHub release. The release notes open with the app's name, id, version and API version. The release fails when the tag differs from the manifest `version`.

## Manifest

`src/appmeta/manifest.json` carries the app's identity and a couple of knobs (see the [apps documentation](https://github.com/busy-app/busybar-firmware/blob/dev/documentation/JavaScript%20Applications.dox.md)):

| Field | Description |
| --- | --- |
| `format_version` | manifest format, `1` — required |
| `id` | up to 32 characters — required |
| `name` | display name — required |
| `version` | semver, e.g. `1.0.0` — required |
| `api_version` | minimum BUSY Bar HTTP API version the app needs, e.g. `27.12.0` — required |
| `description`, `author` | free form, default `""` |
| `heap_size_kib` | memory for the app heap, 1–512, default 128 |
| `debug` | when true, shown only in developer mode, default false |

Raise `heap_size_kib` if the app runs out of memory.

## Node version

The app builds on Node 24 — the version in `.nvmrc` and the range `engines` allows. Node 26 breaks the build and is excluded. With `fnm` or `nvm` installed, `fnm use` / `nvm use` picks the right one up from `.nvmrc`.

## Settings

To give the app a settings screen, add `src/appmeta/settings.json` describing the fields, then read the stored values:

```ts
import { loadValues } from "@shared/settings";

const values = await loadValues();
```

`loadValues()` returns `null` when nothing is stored yet — use the defaults.

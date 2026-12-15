# Publishing Tide Clock to the BUSY Bar Apps Catalog

Follows https://docs.busy.app/bar/dev/js-apps/publish-in-catalog and the catalog's CONTRIBUTING.md.

- App ID: `io.github.ddrager.tide-clock` (permanent once published)
- Source: https://github.com/ddrager/busy-bar-tide-clock

## Before each release

1. `npm run typecheck && npm test && npm run build`.
2. Install and run it on a BUSY Bar on the latest firmware: `npm run app:install && npm run app:run`. Run it once with Wi-Fi off as well: the app must not crash offline.
3. `node tools/monitor.mjs --seconds 90` watches the running app for stalls and times OK presses.
4. If the screens changed, retake the screenshots: `npm run screenshot -- --name front-1`, press OK, then `--name front-2`. Each must be 72×16.
5. Commit and push. `package-lock.json` must be the only lock file and must be committed.
6. `git rev-parse HEAD` gives the full commit SHA for the catalog manifest.

## The pull request

1. Fork https://github.com/busy-app/busy-apps-catalog.
2. Add `applications/io.github.ddrager.tide-clock/manifest.yml` from `catalog/manifest.yml`, with `commit_sha` filled in. The pull request must change nothing else.
3. Open a pull request titled "Add Tide Clock". Tick the authorship box, and state that AI was used: Claude wrote the app code, which finds the device's rough location through the BUSY apps backend, fetches tide predictions from NOAA or Open-Meteo, and draws them.
4. Automated checks run on every commit; a moderator usually reviews within 1–2 business days. Answer change requests within 14 days.

## Updates

Raise `version` in `src/appmeta/manifest.json`, commit and push, then open a new pull request that changes `commit_sha` and `changelog` in the catalog manifest.

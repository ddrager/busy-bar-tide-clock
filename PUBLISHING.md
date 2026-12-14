# Publishing Tide Clock to the BUSY Bar Apps Catalog

Follows https://docs.busy.app/bar/dev/js-apps/publish-in-catalog.

## Before the first release

- [ ] **App ID.** Replace `io.github.ddrager.tide-clock` with `io.github.<your-github-username>.tide-clock` in `src/appmeta/manifest.json`, `README.md` and `AGENTS.md`. At most 32 characters; it can never change after publication.
- [ ] **Author.** Set `author` in `src/appmeta/manifest.json` and `package.json`, and the name in `LICENSE`.
- [ ] **Test on the device**, on the latest firmware: `npm run build && npm run app:install && npm run app:run` (add `-- --addr <host>` to the `app:` commands over Wi-Fi). Then turn Wi-Fi off and `npm run app:run` again: the app must not crash offline.
- [ ] **Screenshots.** With the app on screen: `npm run screenshot -- --addr <host> --name front-1` for the times and heights, press OK, then `--name front-2` for the countdowns. Each must be 72×16. Uncomment the image in `README.md`.
- [ ] **Public GitHub repo.** `git init && git add -A && git commit -m "Tide Clock 1.0.0"`, then publish it as a public repository. `package-lock.json` must be committed, and no `yarn.lock` or `bun.lock`.
- [ ] `git rev-parse HEAD` gives the full commit SHA.

## The pull request

1. Fork https://github.com/busy-app/busy-apps-catalog.
2. Add `applications/<app-id>/manifest.yml` from `catalog/manifest.yml`, with `origin` and `commit_sha` filled in.
3. Open a pull request titled "Add Tide Clock". Tick the authorship box, and state that AI was used: Claude wrote the app code, which fetches NOAA tide predictions and draws them.
4. Automated checks run on every commit; a moderator usually reviews within 1–2 business days. Answer within 14 days.

## Updates

Raise `version` in `src/appmeta/manifest.json`, commit and push, then open a new pull request that changes `commit_sha` and `changelog` in the catalog manifest.

# Study Buddy — Deployment Notes

Last updated: 30 November 2026

## Deployment status

The standalone application, Vercel API, Google Apps Script backend and WordPress plugin v1.1.0 are committed to `main`. The primary/fallback regression suite passed in [GitHub Actions](https://github.com/vbass236/Zane-study-buddy/actions/runs/46506340967).

Live Vercel deployment, Apps Script publishing, WordPress installation, endpoint/secret configuration and cross-device outage testing are not yet verified.

## Architecture

Browser → Vercel frontend/API → Google Sheets (primary write authority).

WordPress receives versioned snapshots of confirmed Sheets state and automatically serves read-only backup data during eligible primary outages. Writes, matchmaking, credits and session changes pause until Sheets recovers. Never replay a timed-out write against WordPress. No WebSockets, background workers or other Zane application dependencies.

## 1. Vercel

- Import [vbass236/Zane-study-buddy](https://github.com/vbass236/Zane-study-buddy), branch `main`.
- Root directory: repository root; framework preset: Other.
- Build command: `npm run build`; output directory: `public`.
- Keep the checked-in `vercel.json` settings. The API function has a 30-second maximum duration.
- Deploy. For a browser-local preview without live backends, visit `/?demo=1`. Demo data is not shared across devices and is not production data.

## 2. Google Sheets — primary

- Use a dedicated private Study Buddy spreadsheet; do not reuse another Zane application sheet.
- Create or update its dedicated Apps Script project with [Engine.gs source](public/engine.js) and [Backend.gs](scripts/google-apps-script/Backend.gs). Name the first script Engine.gs.
- Set Script Properties: `STUDY_BUDDY_SHEET_ID` (spreadsheet ID) and `STUDY_BUDDY_SECRET` (random secret, at least 32 characters).
- Deploy as a web app, execute as the owner, with access allowing the server-to-server request. The script authenticates requests using the shared secret. Keep the sheet private.
- Copy the HTTPS deployment URL ending in `/exec`.

## 3. WordPress — fallback

- Download the plugin artifact from a successful [GitHub Actions run](https://github.com/vbass236/Zane-study-buddy/actions/runs/46506340967), then extract its inner installable plugin ZIP. Alternatively zip the [plugin directory](wordpress/zane-study-buddy).
- Upload through WordPress → Plugins → Add New → Upload Plugin. Activate on the intended site, not network-wide. Requirements: WordPress 6.2+, PHP 8.1+, HTTPS and InnoDB.
- Configure `ZANE_STUDY_BUDDY_SECRET` in wp-config.php or the hosting environment. It must match the Apps Script and Vercel secret.
- Open Tools → Study Buddy and copy the REST endpoint; exclude it from caching. HTTPS must be recognized by WordPress.
- The plugin uses its own prefixed `zsb_state_v1` table. Row 1 is separate standalone WordPress state; row 2 is the Sheets mirror. Do not promote row 1 during a Sheets outage.

## 4. Vercel environment variables

Set these server-side variables in the intended Vercel environment and redeploy:

```env
STUDY_BUDDY_BACKEND=sheets-fallback
APPS_SCRIPT_URL=
WORDPRESS_API_URL=
STUDY_BUDDY_SECRET=
```

Use the actual deployed Apps Script /exec URL and the exact HTTPS WordPress REST URL (typically /wp-json/zane-study-buddy/v1/dispatch). Use the same secret in all three services. Never commit actual credentials or expose them to the browser.

## 5. Acceptance checks

- [ ] Live app loads without a backend configuration warning.
- [ ] Two separate devices create distinct aliases, match, ready up and see synchronized timers.
- [ ] Refresh resumes an existing session; pulse checks and group/circle membership work.
- [ ] Completion and forfeiture update virtual credits once.
- [ ] WordPress receives a confirmed, versioned Sheets snapshot.
- [ ] In staging, simulate Sheets unavailability: backup reads are labelled read-only; writes return 503 and are not replayed.
- [ ] Restore Sheets: normal reads/writes resume, balances reconcile and the mirror catches up.
- [ ] Verify access controls, database backups and hosting rate limits before public launch.

## Operational limits

The mirror is best-effort and may lag; snapshots older than 24 hours are rejected. A full writable failover is not implemented. Do not switch the backend to standalone WordPress during an outage. If a spreadsheet is replaced/restored or a dataset mismatch occurs, stop writes and reconcile before resetting the mirror.

For detailed setup, safeguards and recovery instructions see [FAILOVER.md](wordpress/FAILOVER.md), [WordPress README](wordpress/README.md) and [application README](README.md).

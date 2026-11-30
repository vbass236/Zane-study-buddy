# Sheets primary + WordPress fallback

1. Update the dedicated Apps Script project with the current Backend.gs and Engine.gs (public/engine.js). Deploy a new web app version. Keep the existing private sheet.
2. Install/upgrade the dedicated Study Buddy plugin to 1.1.0. It keeps row 1 (standalone WordPress mode) separate from row 2 (Sheets mirror). No other application tables are touched.
3. Configure the same random server-side secret in Apps Script Script Properties, WordPress wp-config.php (ZANE_STUDY_BUDDY_SECRET) and Vercel (STUDY_BUDDY_SECRET). Never commit it.
4. Vercel environment: STUDY_BUDDY_BACKEND=sheets-fallback, APPS_SCRIPT_URL=https://script.google.com/macros/s/.../exec, WORDPRESS_API_URL=https://your-host/wp-json/zane-study-buddy/v1/dispatch. Redeploy.
5. Open the app and make a successful live GET or POST. Each successful Sheets response supplies a versioned snapshot to the Vercel proxy; the proxy updates the dedicated mirror and strips the snapshot before responding to the browser. A failed mirror never causes a confirmed primary write to be replayed. The browser displays a backup warning.
6. Verify via a staging deployment: create two aliases, match, ready, and check both stores. Simulate primary unavailability without changing the production sheet. GET profile, session, stats, circles and leaderboard should show last confirmed state and its timestamp. POST must return 503. Recover Sheets and check that normal actions resume and balances match.

## Guarantees and limits
- Sheets is the single write authority. A timeout may mean a write committed; the proxy never repeats it on WordPress. 4xx responses from Sheets are returned directly. 5xx/timeouts can trigger read-only fallback.
- WordPress accepts only snapshots from the same dataset, and only newer revisions under a row lock. Out-of-order snapshots cannot overwrite new state. A different dataset requires administrator review.
- Backup reads project a copy at the snapshot timestamp; no rewards, penalties, presence changes or new sessions are persisted. Current device countdown may reach zero but final settlement requires Sheets recovery. Snapshots older than 24 hours are rejected. Missing/unconfirmed private records return 503, not a false 404.
- The backup is best-effort, not zero-data-loss replication. Snapshot transmission on each successful request is intentionally simple for low volume; the mirror writes only changed revisions. If the backup lags, the primary remains available. No WebSockets, background workers, or connections to other Zane systems.
- There is **no automatic write failover**. A full writable failover would require fencing Sheets and a verified migration from the latest committed state before enabling WordPress. Do not change STUDY_BUDDY_BACKEND to wordpress during an outage: standalone WordPress uses a separate row and would split data. The mirror remains read-only until Sheets returns. 
- If the spreadsheet is replaced/restored to an earlier revision, stop writes and have an administrator reconcile data before resetting the mirror. Do not delete the mirror simply to suppress a dataset conflict.
- Deployment and live outage drills are required; automated tests cover the engine and provider contract, not production endpoints.

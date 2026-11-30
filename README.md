# Zane Study Buddy — Vercel recovery

Study Buddy is the **Library Effect / Night Class** peer-accountability product recovered from the Replit `Sheets-Script-Sync` export (May 2026). This deployment is a lean, dependency-free web port of that app's original flows and navy/white design. The complete original React/Express Replit source is not yet imported into this GitHub repository; its exported Git history must be retained separately. No other Zane product, repository or data source is connected.

## Preview immediately
Import this GitHub repository into Vercel, select Other framework (if asked), leave the root directory at the repository root, and deploy. Build command and output directory are defined in `vercel.json`. No third-party packages or environment variables are needed to view the interface. Select **Open local demo** or visit `/?demo=1` to test the shared session logic without backend configuration. For a two-person demo, open a second independent tab/window, choose a different demo identity, and select the same duration/category. Demo records stay inside that browser only, never sync between devices, and are clearly marked as demo.

## Enable real cross-device sessions — Sheets primary, WordPress fallback

Recommended configuration: `STUDY_BUDDY_BACKEND=sheets-fallback`, both HTTPS endpoint URLs, and the same server-side secret. See [failover behavior and setup](wordpress/FAILOVER.md). The primary is the only write authority. WordPress automatically serves the latest confirmed snapshot for read-only requests during a primary outage; session changes, credits and matchmaking pause rather than risk divergent records. The client displays backup status. Sheets resumes automatically. Standalone WordPress mode is separate, not a promotion of the mirror.

**WordPress:** Install the standalone plugin in [wordpress/](wordpress/README.md), configure its shared secret, set the Vercel backend to WordPress, and redeploy. The frontend uses the same API routes and polling. No other Zane systems are connected. The GitHub Actions build packages an installable plugin ZIP.

**Sheets (optional alternative):** Set STUDY_BUDDY_BACKEND=sheets explicitly if using Sheets. Follow these instructions:
1. Create a NEW dedicated Google Sheet, private to the administrator. Do not reuse any Zane spreadsheet.
2. Create a NEW Apps Script project. Copy `public/engine.js` into a script file named Engine.gs and `scripts/google-apps-script/Backend.gs` into Backend.gs.
3. Under Project Settings → Script Properties set `STUDY_BUDDY_SHEET_ID` to the new sheet ID and `STUDY_BUDDY_SECRET` to a random secret of at least 32 characters. Never commit the secret.
4. Deploy as Web App, Execute as Me, Who has access: Anyone. The web app validates the shared secret on every POST. The spreadsheet itself remains private.
5. In Vercel → Environment Variables add `APPS_SCRIPT_URL` (the deployed /exec URL) and the same `STUDY_BUDDY_SECRET`. Redeploy.
6. Use two independent devices to create study aliases, match, ready up, send a pulse, complete/forfeit and verify leaderboard and persistent state. The project intentionally fails closed if Sheets is unreachable; demo data is never written to the live sheet.

## Design and rules
- 25, 50, 120 minute sessions; Library Desk (1-on-1) and Car Park (small groups, default capacity 4). All present participants must ready up; at least two are required. A single active session per device profile.
- Server-side start/end timestamps and polling replace the original process-local WebSocket timer. Vercel supports WebSockets, but the stateless design avoids relying on an individual function instance for shared state. A refresh does not reset the timer. Explicit forfeits settle virtual stakes; temporary connectivity loss does not automatically penalize a learner.
- 1,000 initial virtual credits, 1,000 reserved at start, 500 net focus bonus upon completion. A depleted profile can receive one daily practice refill. No cash, purchases or monetary value.
- Groups support multiple participants; an explicit forfeit distributes the stake among remaining members. Same-circle matchmaking is separate from public matching.
- Focus circles have membership, owner-only cancellation, capacity, recurring days and suggested WAT time, invitation links and separate live lobbies. Scheduling does not auto-start a meeting or send notifications.
- Device-scoped anonymous identity uses a random 256-bit bearer credential; only its SHA-256 digest enters Sheets. This prevents a caller from using another alias as authority, but is not a recoverable cross-device account or verified identity. Use nicknames. Do not share personal contact information.
- Shared state is serialized under Apps Script LockService, and session settlement and balances are written together. The state sheet is a bounded low-volume prototype store (~960k encoded characters), not a high-concurrency database. Review Google Apps Script quotas and introduce an appropriately transactional backend before a large launch.
- Fixed pulse only; no open chat, audio, video, or external contact features.

## Checks
`npm run build` checks JavaScript syntax. `npm test` exercises the state engine. A live Sheets end-to-end test, quota/load testing, accessibility/browser testing and moderation/rate limiting review are still required before public launch. Do not treat a local demo as live readiness.

## Original-source recovery
The Replit snapshot is commit `c347470b9fac405f8e8fe5e3c8bd299ad180ab5a` (May 18, 2026), with 228 tracked files. Preserve the exported original Git bundle privately; the deployment port here does not claim to contain that full React/Express tree.

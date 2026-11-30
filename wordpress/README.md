# Zane Study Buddy — WordPress backend 1.1.0

For the recommended Sheets-primary/WordPress-fallback setup, see [FAILOVER.md](FAILOVER.md). The instructions below describe standalone WordPress mode only.

A standalone REST plugin for the existing Study Buddy Vercel frontend. WordPress 6.2+ / PHP 8.1+ / HTTPS / InnoDB are required. No WebSockets, cron, external libraries, WordPress login or other Zane services. The browser continues to poll Vercel; the PHP request completes normally.

## Install
1. Zip the **zane-study-buddy** directory (containing zane-study-buddy.php and engine.php) and upload it in WordPress → Plugins → Add New → Upload Plugin. A ZIP is also produced by the GitHub Actions workflow.
2. Activate the plugin on the intended site, not network-wide. It creates one dedicated table with the site's WordPress prefix: zsb_state_v1. It does not touch other application tables.
3. Generate a random secret of at least 32 characters, e.g. using a password manager or openssl rand -hex 32. In wp-config.php, before the stop-editing comment, add:
   define('ZANE_STUDY_BUDDY_SECRET', 'YOUR_RANDOM_SECRET');
   Alternatively configure the server environment variable of the same name. Never commit or share the actual secret.
4. Open WordPress → Tools → Study Buddy. Copy the displayed REST endpoint. Ensure HTTPS is correctly recognized by WordPress (including reverse proxy settings) and exclude the endpoint from all caches. The backend is intentionally not directly callable without the secret.
5. In Vercel set:
   STUDY_BUDDY_BACKEND=wordpress
   WORDPRESS_API_URL=https://your-host.example/wp-json/zane-study-buddy/v1/dispatch
   STUDY_BUDDY_SECRET=<same secret>
   Redeploy. Leave APPS_SCRIPT_URL unset or unused. WORDPRESS_API_URL must be the exact HTTPS endpoint; redirects are rejected. Plain-permalink REST URLs using rest_route are supported.
6. Open the Vercel site in live mode (not demo). On two devices, create different aliases, match a 25-minute session, mark ready, reload, pulse, forfeit or wait until the server timer ends, and verify balances. Test group lobbies and circle membership too.

## Contract and data
The authenticated POST endpoint accepts {method,path,actor,body,query}. Logical routes mirror the existing frontend. The Vercel proxy sends the shared secret in X-ZSB-Secret and hashes the 256-bit device bearer token before forwarding actor. The PHP response is {status,data}; HTTP status matches status. The plugin never returns credentials or raw database errors. No CORS is needed because the browser speaks only to its own Vercel origin.

Session and credit updates are serialized by an InnoDB transaction and SELECT FOR UPDATE. The database clock used by the engine is the PHP server's current Unix time; keep host time synchronized. Expired sessions settle on the next successful API request, not on a long-running process. There is no background worker. Presence is approximate; disconnecting does not automatically forfeit credits. Credits have no cash value.

The state table is a deliberately bounded low-volume design: up to 4 MiB serialized state, 5,000 profiles/circles and 20,000 session records, whichever limit arrives first. A row lock is held briefly for each request; heartbeat persistence is throttled to 15 seconds. Successful writes are limited per identity; new profiles are globally limited per minute. This is not comprehensive denial-of-service protection: add hosting/Vercel rate limits before a public launch. Public aliases and circle descriptions should not include contact details. A recoverable account system and moderation tooling are not included.

There is no automatic migration of legacy Sheets records; switching providers starts a separate data store. Deactivation and uninstall preserve data deliberately. Back up the table; remove it manually only if intentional. Do not switch providers during active sessions. No other Zane repository, spreadsheet or application is involved.

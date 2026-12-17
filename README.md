# KURO SNS

KURO SNS は KURO Lab 本体から独立したアプリケーションリポジトリです。

## Public sites
- Primary: https://kurosns.cc.cd
- Secondary: https://kuro2.cc.cd
- API: https://api.kurosns.cc.cd

Both public hostnames are connected to the KURO SNS Pages project and currently serve the same frontend build and shared backend/user data. The legacy URL `https://kurolab.cc.cd/kurosns` is a static, no-data selector page that lets visitors choose either public hostname and preserves nested paths and query strings.

## Application
- PC entry: `index.html`
- Compatibility entry: `kuro-sns.html`
- Mobile web / PWA: `mobile/index.html`
- Capacitor configuration and native build scripts: `mobile/`
- KURO WORLD real-time server: `world-server/`

## Backend
- Cloudflare Worker: `kuro-sns-worker.js`
- Worker configuration: `wrangler.toml`
- Supabase authentication / profile functions: `supabase/`
- Secondary Supabase gateway: `kuro2-supabase-gateway/worker.js`, routed at `kuro2.cc.cd/supabase-proxy*`.
- Primary `kurosns.cc.cd` keeps the existing `api.kurosns.cc.cd` Supabase proxy. Both domains share the same Supabase project and user data.
- Cloudflare migration history: `cloudflare/migrations/`

The frontend uses `https://api.kurosns.cc.cd`. Keep `kuro-sns-config.js` pointed at this dedicated API host.

## Legacy URL selector\n- Source: `legacy-selector/worker.js`\n- Worker: `kurosns-legacy-selector` on the legacy `kurolab.cc.cd` zone.\n- Routes: `/kurosns` and `/kurosns/*` only.\n- It makes no API calls and does not proxy KURO SNS application traffic through KUROLAB.\n\n## Deployment
- Frontend: Cloudflare Pages, connected to this repository's `main` branch.
- API: Cloudflare Worker `kuro-sns-api`, configured by `wrangler.toml`.
- WORLD server: deploy `world-server/` as its own Node.js service. Configure its Supabase credentials in the hosting platform; do not commit secrets.

KUROLAB-related account, shared-follow, stamp, and notification integrations remain explicit service integrations. KUROLAB is no longer the frontend hosting path for KURO SNS.


## Data retention

The daily Cron Trigger on `kuro-sns-api` runs the bounded retention sweep at 03:17 UTC (12:17 JST):
- Posts and their reply threads: 365 days. A saved post anywhere in a thread protects the whole thread.
- Direct messages, group messages and community messages: 180 days.
- Manually deleted chat messages: physically removed 30 days after deletion.
- Pinned chat messages are protected from age-based cleanup.
- Notifications: 30 days; stories: 24 hours, including their views and reactions.

Each daily run processes at most 20 old post roots and 200 messages per chat type, then continues on the next run. Related reactions, read receipts, pins and edit data are removed before the source rows.

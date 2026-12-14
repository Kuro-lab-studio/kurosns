# KURO SNS

KURO SNS は KURO Lab 本体から独立したアプリケーションリポジトリです。

## Public sites
- Primary: https://kurosns.cc.cd
- Secondary: https://kuro2.cc.cd
- API: https://api.kurosns.cc.cd

Both public hostnames serve this repository's same frontend build and share the same backend and user data.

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
- Cloudflare migration history: `cloudflare/migrations/`

The frontend uses `https://api.kurosns.cc.cd`. Keep `kuro-sns-config.js` pointed at this dedicated API host.

## Deployment
- Frontend: Cloudflare Pages, connected to this repository's `main` branch.
- API: Cloudflare Worker `kuro-sns-api`, configured by `wrangler.toml`.
- WORLD server: deploy `world-server/` as its own Node.js service. Configure its Supabase credentials in the hosting platform; do not commit secrets.

KUROLAB-related account, shared-follow, stamp, and notification integrations remain explicit service integrations. KUROLAB is no longer the frontend hosting path for KURO SNS.

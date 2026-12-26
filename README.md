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
- Posts, replies and their complete threads: 30 days.
- Direct messages, group messages and community messages: 30 days.
- Manually deleted chat messages: physically removed 30 days after deletion.
- Pinned and bookmarked content does not extend retention.
- Notifications and stories: 30 days, including story views and reactions.

The sweep is bounded to 20 post roots and 200 messages per chat type per run, then continues on the next day. Each daily run logs the remaining expired post-root and chat-message counts as `pendingPosts`, `pendingDirectMessages`, `pendingGroupMessages` and `pendingCommunityMessages`; a non-zero backlog emits an `overdue content remains` warning so operators can verify whether the daily throughput is sufficient. Related reactions, read receipts, pins, bookmarks, comments, polls and edit records are removed with their source content.

### Cloudinary uploads

- New user media uploads are placed in `kurosns/user-media-30d` and tagged `kurosns_retention_30d`.
- The Worker records each uploaded `public_id` and resource type in `DB_SOCIAL.kurosns_media_retention_queue`, with an expiry timestamp 30 days after upload.
- When expiring posts, replies, stories, direct messages, group messages or community messages are removed, their Cloudinary URLs are also added to the cleanup queue.
- Shared sticker catalogue assets under `kurosns/stickers/` are deliberately excluded.
- The daily Cron deletes queued image/video/raw assets using the Cloudinary Admin API and removes queue rows only after Cloudinary confirms deletion. Failed deletions stay queued for retry.
- The Worker needs two Cloudflare secret bindings: `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`. Configure these in the `kuro-sns-api` Worker Settings → Variables and Secrets, using the API key and secret from the Cloudinary console. Do not commit these values or send them in chat.


## Public product information

- Service overview: https://kurosns.cc.cd/about/
- FAQ: https://kurosns.cc.cd/faq/
- Getting started: https://kurosns.cc.cd/help/
- Search crawler guidance: `/robots.txt` and `/sitemap.xml`

The official public sites use the shared server-side KURO SNS account and data services. The browser-only LocalAPI is retained solely for unconfigured local development/testing and is not used as the production account or synchronization system. Device-specific presentation settings (such as theme and feed display) may still be stored in the browser.

PC and mobile have independently maintained frontends, but share the same API, authentication, and account data. The public product pages describe the current shared features and distinguish profile links from external sign-in providers.
## Report moderation access

The report management centre at `/admin/reports/` is protected by Worker-side authorization. Add either of these non-secret Worker variables in the `kuro-sns-api` Worker settings (Variables and Secrets):

- `REPORT_ADMIN_HANDLES`: comma-, semicolon-, or newline-separated KURO SNS handles. An optional leading `@` is accepted.
- `REPORT_ADMIN_USER_IDS`: comma-, semicolon-, or newline-separated Supabase user UUIDs.

Only explicitly listed accounts (plus any currently configured global super-admin) receive the `reportAdmin` profile flag or access to report review/update/delete actions. Do not add an account without confirming the intended operator.


## KURO SNS Bots

Bot Developer Portal: https://kurosns.cc.cd/bots/

- Anyone with a KURO SNS account can create a Bot.
- Public Bots are listed only after review approval.
- Bot code runs on an external server and connects with a dedicated Bot token.
- Initial release: community Bots, message events, slash-command events, and message sending.
- GitHub integrations: each Bot can connect multiple repositories and send verified Issues / Pull Requests / review events to a selected existing community channel. Setup instructions are in `cloudflare/README.md`.
- Deployment and secret setup: see `cloudflare/README.md`.

## License

Original materials in this repository for which KUROLAB owns or controls the necessary rights are subject to the [KUROLAB Proprietary License (KPL-1.0)](LICENSE). Third-party components and materials remain subject to their respective owners' terms and licenses. See `LICENSE` for details.

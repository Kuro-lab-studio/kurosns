# KURO WORLD Colyseus server

Standalone Node.js server for KURO WORLD real-time multiplayer.

## Deployment

This folder is ready to deploy as a Docker service (including Railway).

- Set the service root directory to `world-server`.
- Build from the included `Dockerfile`.
- Expose the service's assigned HTTP port (the process reads `PORT`, default `2567`).
- Configure the environment variables below.
- Enable WebSocket upgrades on the public HTTPS endpoint.

Required server-side environment variables:

- `SUPABASE_URL`: KURO SNS Supabase project URL.
- `SUPABASE_ANON_KEY`: Supabase anon/publishable key. Never use the service-role key here.
- `PORT`: optional; defaults to `2567`.

The server validates each KURO SNS access token with Supabase Auth and resolves the public display name from the signed-in user's profile. Tokens and Supabase credentials are not stored in this repository.

The health check is available at `/health`.

After deployment, set `colyseusEndpoint` in `kurosns/world/world-config.js` to the public HTTPS origin assigned to this service. The browser SDK upgrades the connection to WebSocket automatically.

## Local development

Requirements: Node.js 20+.

```sh
npm install
cp .env.example .env
# Fill the local values in .env; do not commit it.
npm run dev
```

## Capacity

The initial room cap is 100 concurrent players. This is a software-side ceiling, not a performance guarantee. The actual safe capacity depends on the selected host's CPU, memory, network, region, and message rates. Run staged load tests before opening the world publicly.

For multiple server processes, add a shared Colyseus presence/driver and a load balancer; a single in-memory process is the first deployment stage, not the final horizontal-scaling architecture.


This service is maintained in the standalone `Kuro-lab-studio/kurosns` repository. Set the Railway service source to this repository and its root directory to `world-server`.

# free-connector spike — Free connect-own-server transport spike (Wave 0)

## Verdict

**Gate: FAIL (fail-closed).** The mechanism is proven locally end-to-end
(19/19 harness checks, below), but the live Workers Free deploy could not be
measured in this environment: `wrangler deploy` fails with the configured
API token (`Authentication error [code: 10000]` on `/memberships`; the token
lacks Workers Scripts edit permission). Per §4 free-connector spike / §6.4, quota and
billing-safety must be *shown*, not assumed — so the gate stays closed until
the live run passes with a token that can deploy. the one-click remote package must not start on
this evidence alone.

Re-attempted 2026-12-27 after the owner granted permission to proceed:
`wrangler deploy --dry-run` passes (local bundle only, 15.89 KiB) but the
real `wrangler deploy` still exits 1 at account authentication — the
configured token is unchanged and still lacks Workers Scripts:Edit.
Nothing was published. Gate remains FAIL (fail-closed) until a token with
Workers Scripts:Edit is supplied via wrangler secret / protected env
(never chat, URL, argv, log, or committed file).

This is a spike prototype only (`deploy/cloudflare/connector/`); no product
integration until the gate passes.

## Chosen default and fallback

- **Default — option (a): ZCode connector over WSS → free Worker + Durable
  Object (SQLite backend).** Browser ⇄ Worker ⇄ DO ⇄ (outbound WSS) ⇄
  connector on the user's machine ⇄ loopback REH. No inbound ports on the
  user machine, no shared Wisp, user-owned REH only.
- **Fallback — option (b): `cloudflared` tunnel + gateway hostname.**
  Documented only, not prototyped: requires a Cloudflare account + zone for
  the gateway hostname; heavier user-side setup than the connector.

## Measured results (local simulator, wrangler 4.66.0, Node v24.22.3)

```
wrangler dev --local --port 8793 --var CONNECTOR_ENROLL_SECRET:<test> --var CONNECTOR_SESSION_SECRET:<test>
CONNECTOR_GATEWAY=http://127.0.0.1:8793 CONNECTOR_ENROLL_SECRET=<test> CONNECTOR_SESSION_SECRET=<test> \
  node test/spike-test.mjs
```

All 19 checks passed (`exit 0`), including:

| Check | Measured |
| --- | --- |
| enroll (secret in header, token in POST body only) | HTTP 200; token absent from URL and connector argv |
| connector has no listening socket | `2 socket rows, none LISTEN` |
| HTTP GET proxy | HTTP 200 in 21 ms, custom header preserved |
| HTTP POST echo 64 KiB | HTTP 200, 65536 B echoed |
| unauthenticated HTTP | HTTP 401 without session header |
| WS text echo | echo in 5 ms |
| WS RTT ×20 | p50=1 ms, max=2 ms (local loopback) |
| WS large frame | 1 MiB echo in 151 ms |
| connector kill → browser | HTTP 503 (fail-closed, no hang) |
| reconnect after kill | HTTP proxy + WS echo recovered |
| revoke | HTTP 200, then HTTP 403 after revoke |
| secret hygiene | connector logs contain no token |

Local loopback numbers prove the protocol path only; they are **not**
free-tier latency/CPU measurements.

## Free-plan audit (static, from `wrangler.toml` + `src/worker.ts`)

- Worker + Durable Object with **SQLite backend** (`new_sqlite_classes`) —
  the backend available on Workers Free. No Workers Paid features, no
  Containers, no R2, no other clouds. `workers_dev = true`.
- DO storage is minimal: one row per device, one row per outstanding
  single-use ticket (pruned on mint). **No per-frame writes**; sockets use
  the WebSocket Hibernation API so an idle DO is not billed duration.
- Free-plan limits to verify on the live run (per §4 free-connector spike): 100k req/day,
  10 ms CPU/request, 128 MB, 6 pending outbound connections, DO WebSocket
  message billing. Quota exhaustion must fail closed with no auto-upgrade —
  the prototype already fails closed (401/403/503/504 paths above); live
  quota behavior is part of the blocked measurement.
- Secrets: device token and tickets are SHA-256 hashed at rest, presented
  in WS first frames / POST bodies, **never in URLs**; enrollment/session
  secrets are headers/Worker secrets only. The public `?d=<deviceId>` is an
  identifier, not a credential.

## To close the gate (exact commands)

With a Cloudflare API token holding Workers Scripts:Edit on a Free account:

```
cd deploy/cloudflare/connector
npx wrangler secret put CONNECTOR_ENROLL_SECRET
npx wrangler secret put CONNECTOR_SESSION_SECRET
npx wrangler deploy
CONNECTOR_GATEWAY=https://zcode-connector-spike.<account>.workers.dev \
CONNECTOR_ENROLL_SECRET=… CONNECTOR_SESSION_SECRET=… node test/spike-test.mjs
```

Gate passes when the live run is 19/19 and the free-plan limits above are
recorded from the deployed Worker. Until then: **FAIL**.

## Rollback

Spike-only code under `deploy/cloudflare/connector/` plus this memo; no
product path references it. Discard the branch to abandon; nothing shipped
depends on it. Local state (`.wrangler/`, `.dev.vars`) is gitignored and
must never be committed.

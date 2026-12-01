# web platform area

## Purpose

The HTTP server, the websocket stack (connections, sessions, subscriptions, message handling), rate limiting, the SPA fallback and the Vite dev proxy.

## Entry file

`web.module.ts` provides the websocket classes, the rate limiter, the SPA helpers and the proxy trust slot.

## Needs

The `rpc`, `shared`, `observability` and `redis` areas.

## Background work

Timers for rate limit buckets, server timeouts and websocket keepalive; none start before the server starts.

## Tests

Run from `backend/`. Unit tests, no Docker:

```sh
npx vitest run --project unit src/platform/web
```

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

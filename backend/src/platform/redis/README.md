# redis platform area

## Purpose

Redis clients, pub/sub, streams and the consumers built on them: leader leases, the stream drainer and consumer loop, stream health, the waiting list and the write capacity guard.

## Entry file

`redis.module.ts` provides the stream, leader and slot-backed providers; the `NullPorts` set stands in when Redis is not configured.

## Needs

The `shared` and `observability` areas (logging, counters) and `config` for connection settings.

## Background work

The stream health monitor and the leader gate run timers once started; the stream drainer and consumer loop run while the leader lease is held.

## Tests

Run from `backend/`. Unit tests, no Docker:

```sh
npx vitest run --project unit src/platform/redis
```

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

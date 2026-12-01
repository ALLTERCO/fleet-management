# database platform area

## Purpose

Owns the Postgres pool, the priority pool, transaction scopes, call counting and timing, and the stored procedure bridge. Other modules reach it through the providers in the module and the plain functions in `services/`.

## Entry file

`database.module.ts` exports the global `PlatformDatabaseModule` with the runtime, transaction scope, work priority, call count and statistics providers; each is also set into a slot so plain function files can read it.

## Needs

The `config`, `shared` and `observability` areas.

## Background work

The priority pool keeps timers for checkout waits; it starts no workers.

## Tests

Run from `backend/`. Unit tests, no Docker:

```sh
npx vitest run --project unit src/platform/database
```

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

# config platform area

## Purpose

Loads the process configuration: environment reading, tuning numbers, secrets, feature flags and the `AppConfig` provider that other modules read. Config files are read before Nest boots, so a few process-wide values live here by decision.

## Entry file

`config.module.ts` exports the global `PlatformConfigModule`, which provides and exports `AppConfig`.

## Needs

Nothing from other areas. Every other module may import this area.

## Background work

None. A 1 s memo of container limits is the only timed state.

## Tests

Run from `backend/`. Unit tests, no Docker:

```sh
npx vitest run --project unit src/platform/config
```

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

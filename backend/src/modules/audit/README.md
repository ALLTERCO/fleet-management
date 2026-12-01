# audit module

## Purpose

Keeps the audit log: one row per RPC call, login, device event or other
action, with who, when, which method, devices and organization. Rows wait
in an in-memory queue and a timer writes them to Postgres in batches. A
row that overflows the queue or keeps failing goes to a Redis stream, and
a leader-only drainer writes it later. Secrets in params are replaced
with `[REDACTED]` before storage. A leader-only timer deletes old rows.
Admins read rows with `audit.Query`, download a CSV with `audit.Export`,
and read permission changes with `authz_audit.List`.

## Entry file

`audit.module.ts` exports:

- `AuditModule`: a static Nest module; its `PROVIDERS` const lists its
  providers. It has no lifecycle hooks. `AppModule` imports it after
  `FirmwareModule` (`src/app/app.module.ts`).
- `AuditLog`, `AuditOverflowService`, `AuditDrainerWorker`: the classes
  (`services/auditLog.service.ts`, `services/auditOverflow.service.ts`,
  `workers/auditDrainer.worker.ts`).
- `AuditFacadeModule` builds `AuditLog` as a provider and fills
  `services/ports/auditLog.slot.ts`. The free functions in
  `services/AuditLogger.ts` read it through `readyAuditLog()`, which throws
  before Nest has built it, so Nest code and those functions share one
  queue. About 21 files outside this folder call those functions, and the
  layer rules do not let a feature module import `src/app`.
- `Audit` (`public/audit.lifecycle.ts`): the overflow stream and drainer
  steps app calls (spill, stream, spill wait, drainer start and stop),
  over `AuditOverflowService` and `AuditDrainerLifecycleWorker`
  (`workers/auditDrainerLifecycle.worker.ts`).
- The two RPC classes (`AuditRpc`, `AuditAuthzRpc`) are `@RpcController`
  providers; `src/app/boot` registers them at two places with
  `registerRpcController(app, name)` (the names come from
  `AUDIT_RPC_NAMESPACES` in `src/app/wiring/audit.wiring.ts`), so
  `listCommands` keeps its order. The queue's boot and shutdown steps
  are called by `src/app/boot` through the same wiring file.
- `AuditRpcSink` (`services/auditRpcSink.service.ts`), provided as
  rpc-core's `RpcAuditSink` port.
- The ports in `public/ports/audit.access.port.ts` (`AuditAccess`) and
  `public/ports/audit.callContext.port.ts` (`AuditCallContext`).
- `public/types/audit.types.ts`: audit's types for other modules (types
  only).
- `public/audit.bridge.ts`: temporary bridge, one delegating function per
  free function of `services/AuditLogger.ts`, for callers that are not
  Nest providers yet. It goes away when they inject `AuditFacade`.
- `public/audit.lifecycle.ts`: the `Audit` provider and the historical
  secret scrub function, for the app wiring. The app wiring also gives the
  platform health report the overflow stream.
- The sensitive parameter name predicate (`isSensitiveParamKey`) is not
  part of audit's public API: the access log and agent reads import
  platform's `platform/shared/paramRedaction.ts` directly.
- `public/audit.provenance.ts`: action provenance functions (`actionActor`,
  `auditActionWrite`, `isActionRegistry`, `noteActionRun`) for the device,
  storage and variables components.
- `public/audit.testing.ts`: tests only. Queue length, event builders and
  batch-row helpers for specs; production code never imports it.

`moved` is `false` for audit in `scripts/ci/architecture/modules.cjs`.
Other modules import the moved files directly (for example
`services/AuditLogger.ts`). Making `audit.module.ts` the only import
(rule `entry-only-audit`) would close three import cycles: the entry
loads the controllers, which load
`src/modules/rpc-core/component/Component.ts`. That reaches back to
audit through `src/modules/ShellyEvents.ts`, and through
`src/modules/rpc-core/services/RequestContext.ts` to
`src/modules/authn/ExternalTokenUserResolver.ts` and
`src/modules/authn/UserTokenAuthService.ts`. How to cut them is a
pending decision.

The two RPC controllers are `api/rpc/audit.rpc.ts` (`AuditRpc`, namespace
`audit`, with the legacy names `auditlog.query` and `auditlog.export`) and
`api/rpc/auditAuthz.rpc.ts` (`AuditAuthzRpc`, namespace `authz_audit`).
Names are in `api/dto/auditRpc.dto.ts`, permission references in
`api/permissions/auditRpc.permission.ts`. Both keep the standard
`getconfig` and `setconfig` (a `config` on `@RpcController`).
`backend/test/apiDescribeParity.spec.ts` and
`backend/test/v2HandlerRatchet.spec.ts` scan only `*Component.ts` files,
so they no longer cover these two, as for firmware's controllers.
`api/controllers/auditDownload.controller.ts` exports the `AuditDownloadController` class (its `router`),
the HTTP audit CSV, report and export download routes that
`src/app/wiring/webRoutes.wiring.ts` mounts under `/api`. The CI module map keeps
it in the app module, because it uses the platform web helpers.

Folders: `api/rpc/` the two RPC controllers, `api/controllers/` the HTTP
download routes, `services/` holds state
or I/O (queue, overflow stream, row writer, action provenance, query,
device events, historical scrub, CSV export file, export tickets, authz
audit reads), `utils/` row mapping, param extras and the CSV export
helpers, `workers/` the drainer, the
retention timer and the export cleanup, `types/` the entry shape and the
contracts (`audit.interfaces.ts`), `public/` the ports, `permissions/` the
`canViewAuditLog` rule (`api/permissions/audit.permission.ts`, an injectable
that `AUDIT_PERMISSION.viewAuditLog` points at).

## Needs

Ports in `public/ports/audit.access.port.ts` and
`public/ports/audit.callContext.port.ts` (abstract classes, also the Nest
tokens), each filled by one adapter in `src/app/adapters/`, bound by the
`@Global` `AppPortsModule` (`src/app/ports.module.ts`).

| Port | Adapter | Over | Used for |
|---|---|---|---|
| `AuditAccess` | `AuditAccessAdapter` | `src/modules/authz/evaluator` | `canViewAuditLog`, `canCrossOrganizationBoundary` |
| `AuditCallContext` | `AuditCallContextAdapter` | `src/modules/ai/mcpCorrelation.ts` | MCP correlation id on rpc rows |

`AuditAuthzRpc` also takes rpc-core's `PermissionPolicy` by injection.
The device lookup (`connectAuditDeviceLookup`) is connected by
`DeviceCollector` in `onModuleInit`, after the audit queue exists.
`deviceOrgIndex` is unchanged until device-state migrates.

## Background work

Retention (`workers/auditRetention.scheduler.ts`) and export cleanup
(`workers/auditExportCleanup.worker.ts`) are Nest providers. `AuditModule`
registers their start with `BootPhase` in `onApplicationBootstrap` and
stops them in `onModuleDestroy`: they start at boot complete, after
`RuleSweep`, and stop at `Nest.close`. `AppModule` imports audit after
firmware, so firmware's work starts first
(`backend/test/rebootArchitectureContract.spec.ts`). Each takes its
logger through the constructor: `audit.module.ts` makes one per worker
from `LoggerFactory` under the tokens in `types/audit.tokens.ts`, with the
categories `AuditRetentionScheduler` and `audit-export`. The queue
(`AuditLog`) is built at load and shared with callers Nest does not
build, so Nest cannot inject into it. It, the overflow stream
(`AuditOverflowService`) and the drainer (`AuditDrainerWorker`) each keep their logger
as a private field made with `getLogger`, under the categories `audit`,
`audit-overflow` and `audit-drainer`.

`src/app/boot` runs the queue's steps through `src/app/wiring/audit.wiring.ts`:

- Boot: historical secret scrub (`scrubHistoricalAuditSecrets` in
  `services/auditHistoricalSecrets.service.ts`), spill hook and drainer
  start, flush timer start, the two controllers registered.
- Shutdown: drainer stop, then after every producer: flush timer stop,
  final flush, spill wait. A flush at `Nest.close` would leave later
  rows unflushed.
- `Observability.registerModule` runs at file load in
  `services/AuditLogger.ts`, and in `start()` for retention.

Params are still validated in the handlers with `validateOrThrow`. DTO
classes for the three params are not written yet.

## Tests

Run from `backend/`. Unit tests in this folder only, no Docker, about
1 s:

```sh
npx vitest run --project unit src/modules/audit
```

Specs in this folder (`test/`), named after the file they cover:

- `audit.module.spec.ts`: one instance for Nest and the free functions,
  rows written before Nest exists, lifecycle.
- `services/`: `AuditLogger.spec.ts`, `auditOverflow.service.spec.ts`,
  `auditHistoricalSecrets.service.spec.ts`, and seven variant specs
  (`AuditLogger.characterization`, `AuditLogger.durable`,
  `auditLog.service.flushLogScope`, `auditLog.service.retrySpill`,
  `auditOverflow.service.capacity`, `auditOverflow.service.saturation`,
  `auditOverflow.service.dlqEndToEnd`).
- `utils/`: `auditBatchRow.util.spec.ts`,
  `auditEventBuilders.util.spec.ts`, and two variant specs
  (`auditBatchRow.util.characterization`,
  `auditParamExtras.util.characterization`).
- `workers/`: `auditRetention.scheduler.spec.ts`.

Specs outside the folder that pin audit behavior:

- `test/auditRpc.characterization.spec.ts`: `audit.Query`,
  `audit.Export`, `authz_audit.List` through `Commander`, aliases,
  permission and `InvalidParams` codes.
- `test/auditJobs.characterization.spec.ts`: retention tick, export
  cleanup, the export directory.
- `test/auditOverflowDrainer.characterization.spec.ts`: overflow stream,
  drainer, `getStreamsHealth` keys.
- `test/auditNestPath.spec.ts`, `test/auditPorts.spec.ts`,
  `test/auditExportCsv.spec.ts`, `test/auditExportPaging.spec.ts`,
  `test/auditQueryAgentFilters.spec.ts`,
  `test/auditBatchFnColumnGuard.spec.ts`; helpers
  `test/_auditControllers.ts`, `test/_auditRpc.ts`.
- `test/auditRpcContract.spec.ts`: method names, aliases, audit decisions,
  permissions and dispatch answers, one table each; unchanged by the move to
  `@RpcController`.

Integration (dev containers):
`test/integration/auditRpc.characterization.integration.spec.ts`, and
`test/integration/flows/08-audit-write.integration.spec.ts`.

Cost of `log()` (100,000 calls) and `entryToBatchRow` (1,000 rows):

```sh
npx vitest bench --project unit --run scripts/bench/auditLog.bench.ts
```

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

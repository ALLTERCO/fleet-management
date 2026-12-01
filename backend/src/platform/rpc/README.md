# rpc-core module

## Purpose

Runs every JSON-RPC call. `Commander` takes a call from a transport,
resolves aliases, finds the namespace, applies the caller rules, runs the
method, writes the audit row and turns thrown errors into wire errors.
The module also holds the `Component` base class with its decorators,
the `Registry`, request scope, RPC errors, Describe and params validation.

A call takes one of three paths after lookup, chosen at registration:

- **Decorated controller**: a class with `@RpcController` and `@RpcMethod`
  (`utils/rpcCoreController.util.ts`) that does not extend `Component`.
  `RpcCoreDiscovery.registerAll()` finds it with Nest's `DiscoveryService`,
  wraps it in an `RpcCoreHostController` (the `Component` Commander needs)
  and registers it on the Nest-routed path below. `@RequirePermission(ref)`
  names the method's permission from a constant table
  (`rpcPermission.open/write/named/crud/check`), answered by one
  `RpcCorePermissionEvaluator` for the guard and for `isCallPermitted`.
  `@NoRecord()` is read by `RpcCoreRecordInterceptor`, which tells Commander
  to skip the success row; Commander still writes every row, so a failure
  that no interceptor sees is audited the same way. `@RpcAlias(legacyName)`
  adds a legacy wire name. `@RpcController({config})` keeps the standard
  `getconfig` and `setconfig` and the stored config; without it the namespace
  has neither. `registerAll(later)` leaves namespaces for the app to place
  with `registerNamed`, because the registration order shows in
  `listCommands`. Not supported yet: `@RateLimit`, `@AcceptsScopedToken`,
  `@RequiresOrganization`, `@CheckParams` and component events.

The other two paths:

- **Nest-routed**: a controller registered with
  `Commander.registerController(controller, pipeline)`. `RpcPipeline`
  (`services/rpcPipeline.ts`) builds each `@Expose` method's handler once,
  with Nest's `ExternalContextCreator`. A call runs the global
  `RpcPermissionGuard`, then the global `RpcValidationPipe`, then the
  handler. Today: the `firmware`, `ota`, `audit` and `authz_audit`
  controllers.
- **Legacy**: every other namespace, plugins, `ListMethods` and methods
  added with `addMethod` run through `Component.call`
  (`component/Component.ts`).

Both paths ask the same permission rule functions and the same
validator, so each rule exists once. Audit, alias, lookup, the Node-RED
check and error translation stay in `Commander` for both paths. Rate
limits and scoped tokens stay in the transports, before `Commander`.

`RpcPipeline.handlersFor` refuses at registration a controller that the
Nest path cannot run like the legacy path:

- it overrides `call`, `checkPermissions` or `checkParams`;
- it exposes a method named `setconfig` (any case);
- a method uses `@CheckParams` or `@RequiresOrganization`.

A refused controller is not registered: the handlers are built before
anything else is recorded.

Params validation (`utils/validation.ts`, `validateParams`) takes either
a JSON Schema or a DTO class. A DTO class goes to the one function
`validateDto` (`utils/dtoValidation.ts`): class-validator decorators,
with each failure mapped to today's field codes, paths, messages and
order, so `InvalidParams` and `data.fieldErrors` do not change. A union
field uses the generic `OneOf` decorator. The DTO decorators and
`dtoSchema` live in `../../types/api/_dtoClass.ts`, because the frontend
compiles the DTO files. `dtoSchema` gives Describe a JSON Schema that is
byte-identical to the one before. DTO classes today: firmware, ota, and
the `Mail.Send` params. Every other namespace still validates against
JSON Schema.

## Entry file

`rpc-core.module.ts` exports `RpcCoreModule`: it provides `RpcPipeline`
(exported), `RpcPermissionGuard` as `APP_GUARD` and `RpcValidationPipe`
as `APP_PIPE`. `AppModule` imports it.

`moved` is `false` for rpc-core in `scripts/ci/architecture/modules.cjs`.
Other modules still import rpc-core files directly (`Component`,
`Commander`, `RpcError`, validation and the rest). Making
`rpc-core.module.ts` the only import (rule `entry-only-rpc-core`) is a
pending user decision.

Two member files stay outside this folder: `src/model/component/WebComponent.ts`
and `src/model/deviceAdminRpc.ts`.
`src/shared/` (except `logging/`) also counts as rpc-core.

`types/actionActor.ts` (moved from audit) holds the saved-action actor
shape (`ActionActor`) and its reader `readActor`, which
`services/Registry.ts` uses.

## Needs

Ports in `types/rpcPorts.ts` (abstract classes, also the Nest tokens),
each filled by one adapter in `src/app/adapters/`, bound by the `@Global`
`AppPortsModule` (`src/app/ports.module.ts`) that only `AppModule`
imports. `RpcAuditSink` is the exception: the audit module provides and
exports it, and app's wiring reads it with `app.get`.

| Port | Adapter | Over | Used for |
|---|---|---|---|
| `PermissionPolicy` | `PermissionPolicyAdapter` | `modules/authz/evaluator`, `rpc/scope` | CRUD decisions, platform admin, tenant admin authority, the call's organization |
| `RpcAuditSink` | `AuditRpcSink` (audit module, not an app adapter) | `AuditLog`, `auditParamExtras`, audit's `AuditCallContext` port | One audit row per call, the MCP correlation id |
| `RpcCallPolicy` | `RpcCallPolicyAdapter` | `authz/crossOrg`, `nodeRed/serviceDenylist`, `nodeRed/automationSource` | Node-RED refusals, provider support, log scope, automation source |
| `RpcTransportLimits` | `RpcTransportLimitsAdapter` | `web/rateLimit`, `auth/scopedTokenAccess` | Rate-limit pools and scoped-token purposes the decorators declare |

The guard gets `PermissionPolicy` by injection. Components built with
`new` cannot, so a temporary bridge hands them the ports:

- `bindRpcPorts(ports)` in `services/Commander.ts`, one slot, set once
  by `src/app/wiring/rpcCore.wiring.ts` after the Nest context is built.
- Registration (`registerComponent` and `registerController`) gives each
  component its policy (`component.bindPermissionPolicy`) and declares
  its transport limits;
  `Commander.exec` uses `auditSink` and `callPolicy`. An unbound
  component or an unset slot throws.
- Removed when every component is a Nest provider and the transports get
  the dispatcher from Nest.

## Background work

None. The module starts no timers or workers.

## Tests

Run from `backend/`. Unit tests in this folder only, no Docker:

```sh
npm test -- src/modules/rpc-core
```

Specs outside the folder that pin the call pipeline:

- `test/rpcPipeline.characterization.spec.ts`: permission codes,
  firmware's `InvalidParams` codes and paths, audit rows, Node-RED
  refusal, a plugin method, transport-limit metadata.
- `test/rpcPipelineRegistration.spec.ts`: the registration refusals.
- `test/dtoValidation.spec.ts`: each field code, nested DTOs, the
  `OneOf` union, and a differential run against the JSON Schema walker.
- `test/_rpcPorts.ts`: the helper that binds the app's ports for a test.

Per-call cost, 10,000 calls of `firmware.GetAutoUpdateMode` on both
paths:

```sh
npx vitest bench --project unit --run scripts/bench/rpcPipeline.bench.ts
```

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

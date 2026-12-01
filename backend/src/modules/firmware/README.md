# firmware module

## Purpose

Updates device firmware. It keeps the firmware library (shared images),
starts update jobs and runs each unit on its device, runs the weekly
auto-update, and stores firmware uploads for file transfer.

## Contents

```
firmware/
  firmware.module.ts   what the module imports, provides and exports; the Nest hooks
  api/
    rpc/               FirmwareRpc (firmware.*), FirmwareOtaRpc (ota.*)
    permissions/       the permission table and the permission checks
    dto/               the RPC namespace and method name tables
  application/
    services/          the library, uploads, update jobs, auto-update, locks, checks
    workers/           the weekly scheduler and the job worker (start and stop)
    utils/             pure helpers (<topic>.utils.ts)
    types/             internal contracts, tokens and types
  public/              the only folder other modules use
    facade/            FirmwareFacade: the upload handler, the file token lookup,
                       the tenant purge
    types/             the shapes other modules see
  test/                mirrors the folders above; integration/, fakes/, support/
```

## Entry file

Other modules import only `firmware.module.ts` and the files in `public/`.
`firmware.module.ts` exports `FirmwareModule` (a static Nest module), `FirmwareFacade`
(`public/facade/firmware.facade.ts`: the upload handler for file transfer, the file token
lookup, the tenant purge), `firmwareLibraryPath`, `temporaryFirmwareUploadsPath` and the
public types the app wiring needs.

- RPC: `@RpcController` classes with `@RpcMethod` methods, found by rpc-core's
  discovery; permissions are `@RequirePermission(...)` references from
  `api/permissions/firmwareRpc.permission.ts`, names are in `api/dto/firmwareRpc.dto.ts`.
- HTTP: `GET /media/firmware-file/:token` and `POST /media/uploadFirmwareFile` are
  `@Controller` classes in the web layer, `src/app/wiring/firmwareWeb/` (module map `app`;
  the module lint allows `@Module` only in a module's own file or under `src/app/`), with the
  rate limits and the platform-admin guard from `IdentityAccessWebGuards` as Nest middleware.
  They go through the facade (`fileDownloads()`, `uploadHandler()`). `FirmwareWebModule` is
  imported by `AppModule`.

## Needs

Firmware has no ports: every need is another module's facade.

Devices come through `DevicesFacade` (device RPCs, a device's tenant, OTA progress events); the module imports `DevicesModule`.
Loggers come from `LoggerFactory`, settings from `AppConfig`.

## Allowed dependencies

- `@platform/*` (rpc, redis, config, observability, shared, web) and `@contracts/*`
  (the API shapes in `src/types/api`).
- Other modules only through `@modules/<m>/public/...` (identity-access's facade) and
  their `<m>.module` file in `firmware.module.ts`.
- The four ports above for everything else.

## Background work

- `onModuleInit()`: registers the system-job check.
- `onApplicationBootstrap()`: arms the temporary file cleanup, the scheduler and the job
  worker with `BootPhase`; they start at boot complete, after `AlertEngine.start()`.
- `onModuleDestroy()`: stops them; safe if they never started.

## Tests

Run from `backend/`. Unit specs need no Docker:

```sh
npm test -- src/modules/firmware
```

Integration specs (Docker) are in `test/integration/` here and in `backend/test/integration/`
(`flows/05-firmware-update`, `mcpFileTransfer`, `boundary/http/platform-media`).
`backend/test/firmwareRpcContract.spec.ts` and `firmwareRpcDispatch.spec.ts` pin the RPC wire contract.

## Links

- Layout checks: `backend/scripts/lint-architecture/moduleConventions.ts`.

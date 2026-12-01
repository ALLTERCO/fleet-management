// The boot steps of code not yet under Nest, with the work each one does.
import * as DeviceCollector from '../../modules/devices/application/services/DeviceCollector';
import {forgetDeletedDevice} from '../../modules/devices/application/services/device/deviceLoadReconcile';
import * as EventDistributor from '../../modules/devices/application/services/EventDistributor';
import {seedGroupKindCatalog} from '../../modules/devices/application/services/groupKindSeeder';
import {writeSensorCaptureBatch} from '../../modules/devices/application/services/sensorCapture';
import {pushStatusBatches} from '../../modules/devices/application/services/status/statusBatchReceipt';
import {
    ENERGY_REVISION_CHANNEL,
    type EnergyRevision
} from '../../modules/energy/application/services/energyRevision';
import {
    evictCachedUserByCredentialId,
    evictCachedUserByUserId
} from '../../modules/identity-access/application/services/user/cache';
import {initAuthzRuntime} from '../../modules/identity-access/application/utils/authz';
import {
    clearDeletionRestoreQuarantine,
    reinstallDeletionFences
} from '../../modules/organization-lifecycle/application/services/organizationDeletionJournal';
import {
    type OrganizationDeletionRuntime,
    OrganizationDeletionWorker
} from '../../modules/organization-lifecycle/application/workers/organizationDeletionWorker';
import {
    purgeOrganizationReportFiles,
    purgeOrganizationUploadStaging
} from '../../modules/places-dashboards/application/services/uploads/fileTransfer';
import * as postgres from '../../platform/database/PostgresProvider';
import * as Observability from '../../platform/observability/Observability';
import {
    adoptClientDeviceUsage,
    currentClientDeviceUsage,
    registerClientDeviceUsageQuery
} from '../../platform/observability/services/clientDeviceUsage';
import {getSharedRedis} from '../../platform/redis/RedisClients';
import {getLogger} from '../../platform/shared/services/logging/logger';
import {
    Audit,
    scrubAuditSecrets,
    startAuditFlushTimer,
    startAuditOverflow
} from '../wiring/audit.wiring';
import {EditorSession} from '../wiring/automation.wiring';
import {configRc, tuning} from '../wiring/config.wiring';
import {analyzeMissingStatistics} from '../wiring/database.wiring';
import {
    type ConnectionRegistry,
    DeviceIdentityRuntime,
    type DeviceSnapshot,
    type DeviceTrustCache,
    ShellyMessageHandler,
    WaitingRoom
} from '../wiring/deviceConnection.wiring';
import {
    DeviceEventLogger,
    type StatusProjection,
    type WriteDeviceEventRow
} from '../wiring/devices.wiring';
import {
    DeviceEventDrainer,
    IngestDrainer,
    SensorCaptureDrainer,
    type SnapshotDrainer,
    StatusDrainer
} from '../wiring/devicesWorkers.wiring';
import {
    EmStatsOverflowDrainer,
    EmSyncDrainer,
    type EnergyRollup,
    EnergyRollupWorkers
} from '../wiring/energy.wiring';
import {type FirmwareFacade} from '../wiring/firmware.wiring';
import {AuthzVersionListener} from '../wiring/identityAccess.wiring';
import {BackupComponent} from '../wiring/organizationLifecycle.wiring';
import {
    type GeoReference,
    type MediaAssetLibrary
} from '../wiring/placesDashboards.wiring';
import {organizationDeletionStreams, orgSignals} from '../wiring/redis.wiring';
import {Registry} from '../wiring/rpcCore.wiring';
import {type VirtualDeviceProfileSeeder} from '../wiring/virtualDevicesPorts.wiring';
import {ClientConnections} from '../wiring/webPlatform.wiring';

import type {LegacyHeaderSecrets} from '../../modules/alerts-notifications/application/services/notification/legacyHeaderSecrets';
import type {CredentialDigestCrypto} from '../../modules/device-connection/application/services/credential/digestCrypto';
import type {AutoAdmitFinalize} from '../../modules/device-connection/application/services/discovery/autoAdmitFinalize';
import type {GroupPolicySeed} from '../../modules/identity-access/application/services/groupPolicySeed';
import type {StreamHealthMonitor} from '../wiring/redis.wiring';
import type {LegacyBootStepFunctions} from './legacyBootSteps';

/** The boot steps as the app module hands them to the legacy bridge; the drainer and authz listener steps get their workers from Nest. */
export interface AppBootStepFunctions
    extends Omit<
        LegacyBootStepFunctions,
        | 'runStartupDataTasks'
        | 'initRedisAndDrainers'
        | 'armInProcessCaches'
        | 'startIngestReplay'
        | 'seedEmSyncQueue'
        | 'applyEnergyHeldCorrection'
        | 'primeGeoReferenceCaches'
        | 'installOrganizationDeletion'
        | 'restoreOrganizations'
    > {
    installOrganizationDeletion(
        backupComponent: BackupComponent,
        firmware: FirmwareFacade,
        organizationDeletionWorker: OrganizationDeletionWorker,
        closeConnections: (organizationId: string) => void
    ): Promise<void>;
    closeOrganizationConnections(
        connectionRegistry: ConnectionRegistry,
        clientConnections: ClientConnections,
        organizationId: string
    ): void;
    restoreOrganizations(
        organizationDeletionWorker: OrganizationDeletionWorker
    ): Promise<void>;
    runStartupDataTasks(
        authzVersionListener: AuthzVersionListener,
        groupPolicySeed: GroupPolicySeed,
        legacyHeaderSecrets: LegacyHeaderSecrets,
        virtualDeviceProfileSeeder: VirtualDeviceProfileSeeder,
        credentialDigestCrypto: CredentialDigestCrypto
    ): Promise<void>;
    initRedisAndDrainers(
        statusDrainer: StatusDrainer,
        authzVersionListener: AuthzVersionListener,
        emSyncDrainer: EmSyncDrainer,
        emStatsOverflowDrainer: EmStatsOverflowDrainer,
        snapshotDrainer: SnapshotDrainer,
        editorSession: EditorSession,
        energyRevision: EnergyRevision,
        energyRollup: EnergyRollup,
        statusProjection: StatusProjection,
        identityRuntime: DeviceIdentityRuntime,
        trustCache: DeviceTrustCache,
        deviceSnapshot: DeviceSnapshot,
        mediaAssetLibrary: MediaAssetLibrary,
        audit: Audit,
        clientConnections: ClientConnections,
        registry: Registry,
        streamHealth: StreamHealthMonitor
    ): Promise<void>;
    armInProcessCaches(
        eventDrainer: DeviceEventDrainer,
        sensorCaptureDrainer: SensorCaptureDrainer,
        autoAdmitFinalize: AutoAdmitFinalize,
        writeDeviceEventRow: WriteDeviceEventRow,
        deviceEventLogger: DeviceEventLogger,
        identityRuntime: DeviceIdentityRuntime,
        waitingRoom: WaitingRoom
    ): void;
    startIngestReplay(ingestDrainer: IngestDrainer): Promise<void>;
    seedEmSyncQueue(messageHandler: ShellyMessageHandler): Promise<void>;
    applyEnergyHeldCorrection(
        energyRollupWorkers: EnergyRollupWorkers
    ): Promise<void>;
    primeGeoReferenceCaches(geoReference: GeoReference): Promise<void>;
}

/** The boot step bodies of code not yet under Nest; the legacy bridge runs them once Postgres and Redis are connected. */
export class AppBootSteps implements AppBootStepFunctions {
    private readonly logger = getLogger();

    public closeOrganizationConnections(
        connectionRegistry: ConnectionRegistry,
        clientConnections: ClientConnections,
        organizationId: string
    ): void {
        const usage = currentClientDeviceUsage();
        if (usage)
            adoptClientDeviceUsage({
                ...usage,
                rows: usage.rows.filter(
                    (row) => row.clientId !== organizationId
                )
            });
        clientConnections.closeScope(organizationId);
        for (const connection of connectionRegistry.listLiveConnections()) {
            if (connection.organizationId !== organizationId) continue;
            try {
                connectionRegistry.closeConnection(
                    connection.connectionId,
                    'organization_closed'
                );
            } catch (error) {
                this.logger.warn('organization device disconnect failed', {
                    err: error
                });
            }
        }
    }

    public async installOrganizationDeletion(
        backupComponent: BackupComponent,
        firmware: FirmwareFacade,
        organizationDeletionWorker: OrganizationDeletionWorker,
        closeConnections: (organizationId: string) => void
    ): Promise<void> {
        await orgSignals.onAny((signal) => {
            if (signal.kind === 'organization-closed')
                closeConnections(signal.orgId);
        });
        const installRedisFence: OrganizationDeletionRuntime['installRedisFence'] =
            async (scope) => {
                await organizationDeletionStreams.installFence(scope);
                closeConnections(scope.organizationId);
                await orgSignals.publish({
                    kind: 'organization-closed',
                    orgId: scope.organizationId
                });
            };
        await reinstallDeletionFences(installRedisFence);
        organizationDeletionWorker.configureRuntime({
            purgeBackups: (input) =>
                backupComponent.purgeOrganizationCapturedBackups(input),
            installRedisFence,
            purgeRedis: async (scope) => {
                const sessionIds =
                    await organizationDeletionStreams.listUploadSessionIds(
                        scope.organizationId
                    );
                await purgeOrganizationUploadStaging({...scope, sessionIds});
                const artifacts =
                    await organizationDeletionStreams.listTemporaryFirmwareArtifacts(
                        scope.organizationId
                    );
                const {filePaths: temporaryFirmwarePaths} =
                    await firmware.purgeOrganizationTemporaryFirmware({
                        ...scope,
                        artifacts
                    });
                const filenames =
                    await organizationDeletionStreams.listReportFiles(
                        scope.organizationId
                    );
                const {filePaths: reportFilePaths} =
                    await purgeOrganizationReportFiles({...scope, filenames});
                await scope.assertFence();
                return organizationDeletionStreams.purge({
                    ...scope,
                    temporaryFirmwarePaths,
                    reportFilePaths
                });
            }
        });
    }

    public async restoreOrganizations(
        organizationDeletionWorker: OrganizationDeletionWorker
    ): Promise<void> {
        await organizationDeletionWorker.reconcileForRestore();
        await clearDeletionRestoreQuarantine();
    }

    public async runStartupDataTasks(
        authzVersionListener: AuthzVersionListener,
        groupPolicySeed: GroupPolicySeed,
        legacyHeaderSecrets: LegacyHeaderSecrets,
        virtualDeviceProfileSeeder: VirtualDeviceProfileSeeder,
        credentialDigestCrypto: CredentialDigestCrypto
    ): Promise<void> {
        await credentialDigestCrypto.backfillCredentialDigests();
        await scrubAuditSecrets();
        await legacyHeaderSecrets.moveLegacyChannelHeaderSecrets();
        await analyzeMissingStatistics();
        // Inject the DB query primitive into the device-usage exporter so it never
        // imports PostgresProvider directly (would close an Observability↔DB cycle).
        registerClientDeviceUsageQuery(postgres.queryRows);
        // Seed the runtime-editable policy table from env once per deploy.
        // ON CONFLICT DO NOTHING — admin edits survive.
        await groupPolicySeed.seedPolicyDefaults();
        // UPSERT the group_kind catalog from the TS source of truth.
        await seedGroupKindCatalog();
        // Starter catalog for the Custom-path wizard. Idempotent.
        try {
            await virtualDeviceProfileSeeder.seedSystemVirtualDeviceProfiles();
        } catch (err) {
            this.logger.warn(
                'system virtual-device profile seed failed (non-fatal)',
                {
                    err
                }
            );
        }
        // Authz runtime (Redis cache + resolver). Fail-safe — Redis unreachable
        // leaves the runtime null, callers degrade gracefully.
        await initAuthzRuntime();
        const authzListenerDb = postgres.buildConnectionString(
            configRc.internalStorage
        );
        // Never rejects and retries on its own; boot must not wait on an unreachable DB.
        if (authzListenerDb) void authzVersionListener.start(authzListenerDb);
    }

    public async initRedisAndDrainers(
        statusDrainer: StatusDrainer,
        authzVersionListener: AuthzVersionListener,
        emSyncDrainer: EmSyncDrainer,
        emStatsOverflowDrainer: EmStatsOverflowDrainer,
        snapshotDrainer: SnapshotDrainer,
        editorSession: EditorSession,
        energyRevision: EnergyRevision,
        energyRollup: EnergyRollup,
        statusProjection: StatusProjection,
        identityRuntime: DeviceIdentityRuntime,
        trustCache: DeviceTrustCache,
        deviceSnapshot: DeviceSnapshot,
        mediaAssetLibrary: MediaAssetLibrary,
        audit: Audit,
        clientConnections: ClientConnections,
        registry: Registry,
        streamHealth: StreamHealthMonitor
    ): Promise<void> {
        if (tuning.redis.disabled) {
            this.logger.warn(
                'FM_REDIS_DISABLED=true — null Redis adapters active.'
            );
            return;
        }
        // Late energy writes now replace a shared revision, so finished answers may be kept.
        energyRevision.trackEnergyRevisions(postgres.callMethod);
        // Writes outside the app reach Redis through the database's notify; registered once Redis is real.
        void authzVersionListener.addNotifyChannel(ENERGY_REVISION_CHANNEL, {
            onMessage: (payload) =>
                energyRevision.noteEnergyRevisionMessage(payload),
            onConnect: () => energyRevision.replaceDbRevision()
        });
        {
            const {startConsoleLogFanout} = await import(
                '../../modules/devices/application/services/consoleLogFanout.js'
            );
            // Best effort: boot neither waits on nor fails for the shared console.
            void startConsoleLogFanout();
        }
        // Redis runtime telemetry always runs. Per-stream XLEN probes are opt-in.
        {
            const {cmd} = getSharedRedis();
            const streams = tuning.observability.healthMonitorEnabled
                ? [
                      {
                          key: tuning.audit.overflowStreamKey,
                          maxlen: tuning.audit.overflowMaxlen,
                          label: 'audit-overflow'
                      },
                      {
                          key: tuning.status.streamKey,
                          maxlen: tuning.status.streamMaxlen,
                          label: 'status-telemetry'
                      },
                      {
                          key: tuning.deviceSnapshot.streamKey,
                          maxlen: tuning.deviceSnapshot.streamMaxlen,
                          label: 'device-snapshot'
                      },
                      {
                          key: tuning.deviceEvents.streamKey,
                          maxlen: tuning.deviceEvents.streamMaxlen,
                          label: 'device-event'
                      },
                      {
                          key: tuning.energy.emSyncStreamKey,
                          maxlen: tuning.energy.emSyncStreamMaxlen,
                          label: 'em-sync'
                      }
                  ]
                : [];
            streamHealth.start(
                cmd,
                streams,
                tuning.observability.healthMonitorPollMs,
                tuning.observability.healthOverflowRatio
            );
            Observability.registerModule('redisRuntime', {
                stats: () => {
                    const snapshot = streamHealth.runtimeSnapshot();
                    return {
                        ...snapshot,
                        aofEnabled: snapshot.aofEnabled ?? 'unknown'
                    };
                },
                topology: {
                    role: 'sink',
                    cluster: 'storage',
                    upstreams: ['statusQueue', 'emSync', 'audit'],
                    label: 'Redis Runtime',
                    description:
                        'Live Redis version, durability, and eviction configuration',
                    route: '/monitoring/activity',
                    criticality: 'high',
                    dataClasses: ['runtime_identity']
                }
            });
        }
        // Cross-instance signals — fail-safe boot, never crash FM here.
        // Subscribe BEFORE the audit drainer starts so the drainer doesn't
        // observe a signal-driven cache invalidation before its subscriber
        // is wired (C4-2: boot-order independence; OWASP A09).
        try {
            await EventDistributor.subscribeToOrgSignals();
        } catch (err) {
            this.logger.warn('subscribeToOrgSignals failed (continuing)', {
                err
            });
        }
        try {
            const {onDevice} = await import(
                '../../platform/redis/services/redisDeviceSignals.service.js'
            );
            await onDevice((signal) => {
                if (signal.kind === 'purge-marked') {
                    forgetDeletedDevice(signal.shellyID);
                    return;
                }
                if (signal.kind === 'taken-over') {
                    identityRuntime.handlePeerTakeoverSignal(signal);
                    return;
                }
                if (signal.kind !== 'identity-changing') return;
                void identityRuntime
                    .handlePeerIdentityChangingSignal(signal)
                    .catch((error: unknown) => {
                        this.logger.error(
                            'device identity-change telemetry flush failed',
                            {
                                err: error
                            }
                        );
                    });
            });
        } catch (err) {
            this.logger.warn('device signals subscribe failed (continuing)', {
                err
            });
        }
        // Audit DLQ.
        startAuditOverflow(audit);
        // A single-tenant install owns the files from before per-tenant report
        // image folders and per-tenant action variables. The tenant is certain
        // when it is pinned by config or when the database holds exactly one
        // organization; otherwise the files stay and provider support decides.
        {
            const {fmClientOrgId} = await import(
                '../../platform/config/services/configZitadel.service.js'
            );
            const {readSoleOrganizationId} = await import(
                '../../modules/organization/application/services/organizationModel.js'
            );
            const tenant = fmClientOrgId() ?? (await readSoleOrganizationId());
            if (tenant) {
                const moved =
                    await mediaAssetLibrary.adoptLegacyReportImages(tenant);
                if (moved.length > 0) {
                    this.logger.info(
                        'adopted %d legacy report images for tenant',
                        moved.length
                    );
                }
                // A broken old file stays for review; it must not stop the server.
                await registry
                    .adoptLegacyActionVariables(tenant)
                    .catch((error) =>
                        this.logger.error(
                            'legacy action variables not adopted',
                            {
                                err: error
                            }
                        )
                    );
            }
        }
        // Live energy rows that did not fit in memory while PostgreSQL failed.
        emStatsOverflowDrainer.start();
        try {
            await trustCache.subscribeDeviceTrustInvalidations();
        } catch (err) {
            this.logger.warn(
                'device trust invalidations subscribe failed (continuing)',
                {err}
            );
        }
        try {
            const {onSession} = await import(
                '../../platform/redis/services/redisSessionSignals.service.js'
            );
            await onSession((signal) => {
                if (signal.kind === 'force-disconnect') {
                    // Admin-initiated hard-close (deactivate/delete) — peers
                    // must close any open sockets for this user.
                    evictCachedUserByUserId(signal.userId);
                    clientConnections.forceSenderDisconnect(
                        signal.userId,
                        signal.reason ?? 'user-disabled'
                    );
                } else if (
                    signal.kind === 'disconnect' ||
                    signal.kind === 'reconnect'
                ) {
                    // Informational only — one socket opened or closed
                    // normally. Peers do nothing; treating either as a
                    // hard-close would let a single browser tab close kick
                    // the same user's sessions on every other pod.
                } else if (signal.kind === 'auth-changed') {
                    // Role grant / revoke / reactivation — peer rebuilds
                    // user_t + force live WS senders to re-fetch.
                    evictCachedUserByUserId(signal.userId);
                    clientConnections.forceSenderRefresh(signal.userId);
                } else if (signal.kind === 'credential-revoked') {
                    if (signal.credentialId) {
                        evictCachedUserByCredentialId(signal.credentialId);
                    }
                    // Real userId → kick the PAT-bound session by forcing
                    // the sender to re-resolve (fails for revoked PAT).
                    // userId='' (rotation) — no sessions to target. The
                    // credentialId eviction above already cleared the cache.
                    if (signal.userId) {
                        clientConnections.forceSenderRefresh(signal.userId);
                    }
                }
            });
        } catch (err) {
            this.logger.warn('SessionSignals subscribe failed (continuing)', {
                err
            });
        }
        if (tuning.nodeRed.enabled) {
            try {
                await editorSession.startEditorSessionRevocation();
            } catch (err) {
                // Local revocation is wired; only peers' signals are missed.
                this.logger.error(
                    'Node-RED editor session revocation subscribe failed',
                    {err}
                );
            }
        }
        // Status flush DLQ.
        {
            const Observability = await import(
                '../../platform/observability/Observability.js'
            );
            const projectionLogger = getLogger('virtual-projection');
            statusDrainer.startStatusDrainer(async (batch, context) => {
                // Rows the direct fallback already wrote are skipped, not projected twice.
                const owned = await pushStatusBatches(
                    'stream',
                    batch,
                    context.rowBatchIds,
                    context.sourceDevices
                );
                await statusProjection
                    .projectPersistedStatusBatch(owned, context)
                    .catch((err) => {
                        Observability.incrementCounter(
                            'virtual_projection_drain_errors'
                        );
                        projectionLogger.warn(
                            'projection batch failed; status batch will retry: %s',
                            err instanceof Error ? err.message : String(err)
                        );
                        throw err;
                    });
            });
        }
        // Device snapshots: Redis-first persist path drains compact snapshots to PG.
        {
            const dc = await import(
                '../../modules/devices/application/services/DeviceCollector.js'
            );
            snapshotDrainer.start(async (rows) => {
                await deviceSnapshot.storeBatch(rows);
                for (const row of rows) {
                    const device = dc.getDevice(row.externalId) as
                        | {
                              reconcilePersistedBluetoothChildren?: (
                                  persistedConfig?: Record<string, unknown>
                              ) => void;
                          }
                        | undefined;
                    // Reconcile against the drained snapshot, not the live config (write-behind).
                    device?.reconcilePersistedBluetoothChildren?.(
                        row.jdoc?.settings ?? {}
                    );
                }
            });
        }
        // em-sync buffer drainer: writes buffered blocks to PG via the atomic
        // raw+bookmark function, then rolls them up.
        {
            const PG = await import(
                '../../platform/database/PostgresProvider.js'
            );
            emSyncDrainer.start((batch) =>
                energyRollup.appendEmStatsSyncedBatch(
                    batch.rows,
                    batch.cursors,
                    {
                        callDb: PG.callMethod
                    }
                )
            );
        }
    }

    public async startIngestReplay(
        ingestDrainer: IngestDrainer
    ): Promise<void> {
        // Device ingest drainer — opt-in. Replays Phase E captured frames after a
        // prior FM crashed mid-process. Off by default because the consumer
        // (AbstractDevice.onMessage) hasn't been proven idempotent for double
        // processing of the same frame.
        if (
            !tuning.redis.disabled &&
            tuning.ingest.capture &&
            tuning.ingest.drainAtBoot
        ) {
            const dc = await import(
                '../../modules/devices/application/services/DeviceCollector.js'
            );
            ingestDrainer.startIngestDrainer(async (_lane, fields) => {
                if (!fields.organizationId)
                    throw new Error('organization_origin_missing');
                if (
                    await organizationDeletionStreams.isFenced(
                        fields.organizationId
                    )
                )
                    return;
                if (
                    EventDistributor.getDeviceOrg(fields.shellyID) !==
                    fields.organizationId
                )
                    return;
                const dev = dc.getDevice(fields.shellyID);
                if (!dev) return; // device removed between capture and replay
                const msg = JSON.parse(fields.msg);
                const req = fields.req ? JSON.parse(fields.req) : undefined;
                (
                    dev as unknown as {
                        onMessage: (m: unknown, r?: unknown) => void;
                    }
                ).onMessage(msg, req);
            });
        }
    }

    public armInProcessCaches(
        eventDrainer: DeviceEventDrainer,
        sensorCaptureDrainer: SensorCaptureDrainer,
        autoAdmitFinalize: AutoAdmitFinalize,
        writeDeviceEventRow: WriteDeviceEventRow,
        deviceEventLogger: DeviceEventLogger,
        identityRuntime: DeviceIdentityRuntime,
        waitingRoom: WaitingRoom
    ): void {
        // Entity-index cache is event-driven (Entity.Added / Entity.Removed).
        // Subscribe before any device registers entities.
        DeviceCollector.startEntityIndexListeners();
        // Periodic batch-flush of the audit queue. Lifecycle pair —
        // stopAuditFlushTimer is called in onShutdown.
        startAuditFlushTimer();
        // Inject the DB writer so the event-log module stays off the
        // PostgresProvider import graph (breaks a logger->DB cycle).
        writeDeviceEventRow.setDeviceEventLogCallMethod(postgres.callMethod);
        if (
            !tuning.redis.disabled &&
            (tuning.deviceEvents.redisFirst || tuning.deviceEvents.redisShadow)
        ) {
            eventDrainer.start((rows) =>
                writeDeviceEventRow.writeDeviceEventRowBatch(rows)
            );
        }
        if (!tuning.redis.disabled && tuning.sensorCapture.redisFirst) {
            sensorCaptureDrainer.start((batch) =>
                writeSensorCaptureBatch(batch, {callDb: postgres.rawCall})
            );
        }
        // Periodic batch-flush of the device-event-log queue. Lifecycle pair —
        // stopFlushTimer is called in onShutdown.
        deviceEventLogger.startFlushTimer();
        identityRuntime.startDeviceOwnershipHeartbeat();
        // Bind device→org BEFORE approve (so Shelly.Connect sees the org),
        // audit AFTER the intent is consumed.
        waitingRoom.setAutoAdmitHooks({
            preApproveBind: autoAdmitFinalize.bindAutoAdmittedDeviceOrg,
            postFinalizeAudit: autoAdmitFinalize.recordAutoAdmitAudit
        });
    }

    public async applyEnergyHeldCorrection(
        energyRollupWorkers: EnergyRollupWorkers
    ): Promise<void> {
        const {applyHeldCorrectionWindow} = await import(
            '../../modules/energy/application/utils/energyHeldCorrection.util.js'
        );
        const PG = await import('../../platform/database/PostgresProvider.js');
        await applyHeldCorrectionWindow(
            PG.callMethod,
            tuning.energy.heldCorrectionDays
        );
        energyRollupWorkers.start(PG.callMethod);
    }

    public async seedEmSyncQueue(
        messageHandler: ShellyMessageHandler
    ): Promise<void> {
        try {
            await messageHandler.seedEmSyncFromDeviceCollector();
        } catch (err) {
            this.logger.warn('EM sync boot-seed failed (non-fatal)', {err});
        }
    }

    public async primeGeoReferenceCaches(
        geoReference: GeoReference
    ): Promise<void> {
        // Reference data is deploy-static. Empty/missing tables are fine —
        // SearchPlaces/ListCountries fall back to live queries.
        try {
            await geoReference.primeGeoCaches();
        } catch (err) {
            this.logger.warn(
                'geo reference cache prime failed (import-geonames not yet run?)',
                {err}
            );
        }
    }
}

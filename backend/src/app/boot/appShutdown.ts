// The ordered stop of the process: Nest runs it through the root module's shutdown hooks.

import {Injectable} from '@nestjs/common';

import {EventJournal} from '../../modules/ai-assistant/application/services/ai/eventJournal';
import {McpRoutes} from '../../modules/ai-assistant/application/services/web/routes/mcp';
import {AlertEngine} from '../../modules/alerts-notifications/application/services/AlertEngine';
import {TransporterPool} from '../../modules/alerts-notifications/application/services/delivery/transporterPool';
import * as DeviceCollector from '../../modules/devices/application/services/DeviceCollector';
import {DevicePurgeWorker} from '../../modules/devices/application/workers/devicePurgeWorker';
import {SensorTotalsScheduler} from '../../modules/devices/application/workers/sensorTotalsScheduler';
import {EmLiveDebugCaptureService} from '../../modules/energy/application/services/emLiveDebugCapture';
import {EnergyCostDayScheduler} from '../../modules/energy/application/workers/energyCostDayScheduler';
import {EnergyTotalsScheduler} from '../../modules/energy/application/workers/energyTotalsScheduler';
import {shutdownAuthzRuntime} from '../../modules/identity-access/application/utils/authz';
import {PatRevokeWorker} from '../../modules/identity-access/application/workers/user/patRevokeWorker';
import {OrganizationExportWorker} from '../../modules/organization-lifecycle/application/services/organizationExportJobs';
import {OrganizationDeletionWorker} from '../../modules/organization-lifecycle/application/workers/organizationDeletionWorker';
import {envInt} from '../../platform/config/envReader';
import * as postgres from '../../platform/database/PostgresProvider';
import * as Observability from '../../platform/observability/Observability';
import {ClientDeviceUsageSampler} from '../../platform/observability/services/clientDeviceUsageSampler';
import {shutdownSharedRedis} from '../../platform/redis/RedisClients';
import * as Commander from '../../platform/rpc/services/Commander';
import {ForceExitWatchdog} from '../../platform/shared/services/forceExitWatchdog';
import {getLogger} from '../../platform/shared/services/logging/logger';
import {
    JournalDebugRefresh,
    McpOperationRecovery
} from '../wiring/ai-assistant.wiring';
import {
    OAuthStatePruner,
    OutboxWorker,
    RuleSweepScheduler,
    SystemHealthSweepWorker
} from '../wiring/alertsNotifications.wiring';
import {
    Audit,
    flushAuditLog,
    stopAuditFlushTimer
} from '../wiring/audit.wiring';
import {EditorSession} from '../wiring/automation.wiring';
import {tuning} from '../wiring/config.wiring';
import {
    AccessRecheckWorker,
    CertificateExpiryMonitor,
    CertificatePushWorker,
    CredentialPushWorker,
    DeviceIdentityRuntime,
    DeviceIngressCleanup,
    DeviceIngressRotationWorker,
    DeviceSeenFlusher,
    IngressAuditFlusher,
    IngressAuditStream,
    Mdns,
    ShellyMessageHandler,
    ShellyWebsocketHandlerFactory,
    WaitingRoom
} from '../wiring/deviceConnection.wiring';
import {DeviceEventLogger} from '../wiring/devices.wiring';
import {
    CustomKindGaugeScheduler,
    DeviceEventDrainer,
    DeviceLoadReconcileWorker,
    IngestDrainer,
    SensorCaptureDrainer,
    StatusDrainer
} from '../wiring/devicesWorkers.wiring';
import {
    BaselineScheduler,
    EmCompletenessScheduler,
    EmStatsOverflowDrainer,
    EmSyncDrainer,
    EnergyRollupWorkers,
    LiveTariffPullScheduler
} from '../wiring/energy.wiring';
import {
    AuthzVersionListener,
    UserCacheSweep,
    ZitadelActionInboxWorker
} from '../wiring/identityAccess.wiring';
import {DeviceGuiOrigin, Workers} from '../wiring/integrations.wiring';
import {JobWorker} from '../wiring/organizationLifecycle.wiring';
import {UploadStagingCleanup} from '../wiring/placesDashboards.wiring';
import {LeaderGate} from '../wiring/redis.wiring';
import {ReportArtifactCleanup} from '../wiring/reports.wiring';
import {BluetoothProvenanceRetention} from '../wiring/virtualDevicesPorts.wiring';
import * as web from '../wiring/web.wiring';
import {
    PendingSubscriptionRestore,
    SessionSnapshotComposer,
    WebServer
} from '../wiring/web.wiring';
import {
    SessionSnapshotStore,
    stopRateLimitSweep
} from '../wiring/webPlatform.wiring';
import {ModuleLookup} from './appLookup';

import type {BeforeApplicationShutdown, OnModuleDestroy} from '@nestjs/common';

const SHUTDOWN_TIMEOUT_MS = envInt('FM_SHUTDOWN_TIMEOUT_MS', 15_000, 1_000);

/**
 * The ordered stop of the process, run by Nest. The root module's
 * `onModuleDestroy` runs before every other module's, so the steps that come
 * before the modules close sit there. `beforeApplicationShutdown` runs after
 * all of them, so the later steps sit there and the last one exits the
 * process with the code boot's signal handling left in `process.exitCode`.
 */
@Injectable()
export class AppShutdown implements OnModuleDestroy, BeforeApplicationShutdown {
    private readonly logger = getLogger();
    private watchdog: NodeJS.Timeout | undefined;

    public constructor(private readonly app: ModuleLookup) {}

    // Errors are logged so one failed stop() doesn't stop the rest from running.
    private async runStep(
        label: string,
        fn: () => Promise<unknown> | unknown
    ): Promise<void> {
        try {
            await fn();
        } catch (err) {
            this.logger.error(`${label} failed`, {err});
        }
    }

    /** Before the other modules close: stop taking work, drain and flush. */
    public async onModuleDestroy(): Promise<void> {
        const exitCode = Number(process.exitCode ?? 0);
        this.logger.fatal('Shutting down (exit %d)...', exitCode);

        // Backstop: if any step below hangs, exit anyway so a dead port + live
        // process (which the orchestrator never restarts) cannot happen.
        this.watchdog = new ForceExitWatchdog().armForceExit(
            SHUTDOWN_TIMEOUT_MS,
            exitCode
        );

        // 0. Snapshot live sessions before closing — peer process reads on boot.
        await this.runStep('sessionSnapshot.write', async () => {
            if (!tuning.session.snapshotPath) return;
            const snapshotStore = this.app.get(SessionSnapshotStore);
            const snapshot = this.app
                .get(SessionSnapshotComposer)
                ?.composeSnapshot();
            if (snapshot) {
                snapshotStore?.writeSnapshot(
                    tuning.session.snapshotPath,
                    snapshot
                );
            }
        });

        // 0b. Stop the pending-filter sweep so the timer does not pin the loop.
        await this.runStep('pendingFilterSweep.stop', async () => {
            this.app.get(PendingSubscriptionRestore)?.stopPendingFilterSweep();
        });

        // 0c. Hand back every device ownership lease BEFORE the sockets close.
        //     A lease left behind blocks that device from registering anywhere for up
        //     to its 30s TTL — including with this process after a restart, which is
        //     how one restart of a 350-device fleet became a five-minute outage: each
        //     refusal counted against the device's reconnect budget and the limiter
        //     threw it into a 5-minute throttle.
        await this.runStep('deviceOwnership.releaseAll', async () => {
            const released =
                (await this.app
                    .get(DeviceIdentityRuntime)
                    ?.releaseAllDeviceRuntimeOwnership()) ?? 0;
            if (released > 0)
                this.logger.info(
                    'Released %d device ownership leases',
                    released
                );
        });

        // 1. Stop accepting new work.
        await this.runStep('mcp.events.drain', () =>
            this.app.get(McpRoutes)?.drainMcpEventStreams()
        );
        await this.runStep('deviceGui.revocations.stop', () =>
            this.app.get(DeviceGuiOrigin)?.stopDeviceGuiRevocationSubscriber()
        );
        await this.runStep('deviceGui.connections.close', () =>
            this.app.get(DeviceGuiOrigin)?.closeDeviceGuiConnections()
        );
        await this.runStep('web.stop', async () => {
            const webServer = this.app.get(WebServer);
            if (webServer) await web.stop(webServer, 10_000);
        });

        // 2. Reject new RPCs + wait for in-flight to finish.
        await this.runStep('Commander.drain', () => Commander.drain(5_000));

        // 2b. Flush in-memory device-data buffers (status, em_stats, lifetime)
        //     while PG is up and the status drainer can still absorb a spill —
        //     before both stop below — so a graceful reboot doesn't drop them.
        await this.runStep('deviceData.flushPending', async () => {
            await this.app.get(ShellyMessageHandler)?.flushPendingOnShutdown();
        });

        // 2c. Save pending device snapshots while PG is up: the next boot rebuilds
        //     each device from its saved status and diffs its reconnect against it.
        await this.runStep('deviceSnapshots.flushPending', () =>
            Promise.all(
                DeviceCollector.getAll().map((shelly) => shelly.flushPersist())
            )
        );

        // 3. Stop schedulers + workers + drainers in dependency order.
        await this.runStep('DeviceLoadReconcile.stop', () =>
            this.app.get(DeviceLoadReconcileWorker)?.stop()
        );
        await this.runStep('DevicePurgeWorker.stop', () =>
            this.app.get(DevicePurgeWorker)?.stop()
        );
    }

    /** After the other modules closed: the stores, then the exit. */
    public async beforeApplicationShutdown(): Promise<void> {
        const baselineScheduler = this.app.get(BaselineScheduler);
        const emCompletenessScheduler = this.app.get(EmCompletenessScheduler);
        const energyCostDayScheduler = this.app.get(EnergyCostDayScheduler);
        const energyTotalsScheduler = this.app.get(EnergyTotalsScheduler);
        const liveTariffPullScheduler = this.app.get(LiveTariffPullScheduler);
        const sensorTotalsScheduler = this.app.get(SensorTotalsScheduler);
        const oauthStatePruner = this.app.get(OAuthStatePruner);
        const reportArtifactCleanup = this.app.get(ReportArtifactCleanup);
        const uploadStagingCleanup = this.app.get(UploadStagingCleanup);
        const journalDebugRefresh = this.app.get(JournalDebugRefresh);
        const deviceIngressRotationWorker = this.app.get(
            DeviceIngressRotationWorker
        );
        const deviceSeenFlusher = this.app.get(DeviceSeenFlusher);
        const mcpOperationRecovery = this.app.get(McpOperationRecovery);
        const eventJournal = this.app.get(EventJournal);
        const ingressAuditFlusher = this.app.get(IngressAuditFlusher);
        const zitadelActionInboxWorker = this.app.get(ZitadelActionInboxWorker);
        const deviceIngressCleanup = this.app.get(DeviceIngressCleanup);
        const certificateExpiryMonitor = this.app.get(CertificateExpiryMonitor);
        const certificatePushWorker = this.app.get(CertificatePushWorker);
        const credentialPushWorker = this.app.get(CredentialPushWorker);
        const accessRecheckWorker = this.app.get(AccessRecheckWorker);
        const ruleSweep = this.app.get(RuleSweepScheduler);
        const healthSweep = this.app.get(SystemHealthSweepWorker);
        const userCacheSweep = this.app.get(UserCacheSweep);
        const customKindGauge = this.app.get(CustomKindGaugeScheduler);
        const clientDeviceUsageSampler = this.app.get(ClientDeviceUsageSampler);
        const bluetoothProvenanceRetention = this.app.get(
            BluetoothProvenanceRetention
        );
        const statusDrainer = this.app.get(StatusDrainer);
        const alertEngine = this.app.get(AlertEngine);
        const outboxWorker = this.app.get(OutboxWorker);
        const emSyncDrainer = this.app.get(EmSyncDrainer);
        const emStatsOverflowDrainer = this.app.get(EmStatsOverflowDrainer);
        const energyRollupWorkers = this.app.get(EnergyRollupWorkers);
        const ingestDrainer = this.app.get(IngestDrainer);
        const authzVersionListener = this.app.get(AuthzVersionListener);
        const eventDrainer = this.app.get(DeviceEventDrainer);
        const sensorCaptureDrainer = this.app.get(SensorCaptureDrainer);
        const editorSession = this.app.get(EditorSession);
        const organizationDeletionWorker = this.app.get(
            OrganizationDeletionWorker
        );
        const steps: Array<[string, () => Promise<unknown> | unknown]> = [
            [
                'EmCompletenessScheduler.stop',
                () => emCompletenessScheduler?.stop()
            ],
            [
                'EnergyCostDayScheduler.stop',
                () => energyCostDayScheduler?.stop()
            ],
            ['EnergyTotalsScheduler.stop', () => energyTotalsScheduler?.stop()],
            ['SensorTotalsScheduler.stop', () => sensorTotalsScheduler?.stop()],
            [
                'emLiveDebugCapture.stop',
                () => this.app.get(EmLiveDebugCaptureService)?.stop()
            ],
            ['BaselineScheduler.stop', () => baselineScheduler?.stop()],
            [
                'LiveTariffPullScheduler.stop',
                () => liveTariffPullScheduler?.stop()
            ],
            [
                'stopEditorSocketSweep',
                () => editorSession?.stopEditorSocketSweep()
            ],
            ['ReportArtifactCleanup.stop', () => reportArtifactCleanup?.stop()],
            ['stopUploadStagingCleanup', () => uploadStagingCleanup?.stop()],
            ['UserCacheSweep.stop', () => userCacheSweep?.stop()],
            ['DeviceIngressCleanup.stop', () => deviceIngressCleanup?.stop()],
            [
                'ShellyWebsocketHandlerFactory.stop',
                () => this.app.get(ShellyWebsocketHandlerFactory)?.stop()
            ],
            [
                'stopBluetoothProvenanceRetention',
                () => bluetoothProvenanceRetention?.stop()
            ],
            [
                'stopDeviceIngressRotationWorker',
                () => deviceIngressRotationWorker?.stop()
            ],
            ['DeviceSeenFlusher.stop', () => deviceSeenFlusher?.stop()],
            // Just stop the timer — the tail stays in the durable Redis buffer and
            // the next process drains it on boot, so no audit rows are lost.
            ['IngressAuditFlusher.stop', () => ingressAuditFlusher?.stop()],
            // Pending stream entries stay until acked; the next leader drains them.
            [
                'stopIngressAuditDrainer',
                () =>
                    this.app.get(IngressAuditStream)?.stopIngressAuditDrainer()
            ],
            ['stopRateLimitSweep', () => stopRateLimitSweep()],
            ['CustomKindGaugeScheduler.stop', () => customKindGauge?.stop()],
            ['RuleSweep.stop', () => ruleSweep?.stop()],
            ['AlertEngine.stop', () => alertEngine?.stop()],
            // After the listeners stop and before the outbox stops: committed
            // fires queue their deliveries there.
            [
                'AlertEngine.drainAlertFires',
                () => alertEngine?.drainAlertFires()
            ],
            ['AccessRecheckWorker.stop', () => accessRecheckWorker?.stop()],
            ['WaitingRoom.stop', () => this.app.get(WaitingRoom)?.stop()],
            [
                'Mdns.stop',
                () => {
                    const mdns = this.app.get(Mdns);
                    if (mdns?.started()) mdns.stop();
                }
            ],
            ['OutboxWorker.stop', () => outboxWorker?.stop()],
            ['McpOperationRecovery.stop', () => mcpOperationRecovery?.stop()],
            ['stopEventJournal', () => eventJournal?.stop()],
            ['JournalDebugRefresh.stop', () => journalDebugRefresh?.stop()],
            ['BackupJobWorker.stop', () => this.app.get(JobWorker)?.stop()],
            ['CertificatePushWorker.stop', () => certificatePushWorker?.stop()],
            ['CredentialPushWorker.stop', () => credentialPushWorker?.stop()],
            [
                'PatRevokeWorker.stop',
                () => this.app.get(PatRevokeWorker)?.stop()
            ],
            [
                'OrganizationExportWorker.stop',
                () => this.app.get(OrganizationExportWorker)?.stop()
            ],
            [
                'OrganizationDeletionWorker.stop',
                () => organizationDeletionWorker?.stop()
            ],
            [
                'ZitadelActionInboxWorker.stop',
                () => zitadelActionInboxWorker?.stop()
            ],
            [
                'CertificateExpiryMonitor.stop',
                () => certificateExpiryMonitor?.stop()
            ],
            ['OAuthStatePruner.stop', () => oauthStatePruner?.stop()],
            // Redis Streams drainers — let in-flight XACKs flush before exit.
            ['stopAuditDrainer', () => this.app.get(Audit)?.stopAuditDrainer()],
            ['stopStatusDrainer', () => statusDrainer?.stopStatusDrainer()],
            ['stopEmSyncDrainer', () => emSyncDrainer?.stop()],
            ['stopSystemHealthSweep', () => healthSweep?.stop()],
            [
                'stopEmStatsOverflowDrainer',
                () => emStatsOverflowDrainer?.stop()
            ],
            ['stopEnergyRollupWorker', () => energyRollupWorkers?.stop()],
            ['stopIngestDrainer', () => ingestDrainer?.stopIngestDrainer()],
            ['stopDeviceEventDrainer', () => eventDrainer?.stop()],
            ['stopSensorCaptureDrainer', () => sensorCaptureDrainer?.stop()],
            [
                'drainTransporterPool',
                () => this.app.get(TransporterPool)?.drainTransporterPool()
            ],
            [
                'Plugin workers terminate',
                () => this.app.get(Workers)?.terminateAll()
            ]
        ];
        for (const [label, fn] of steps) {
            await this.runStep(label, fn);
        }

        // 4. Flush pending audit logs before DB + device teardown.
        await this.runStep('stopAuditFlushTimer', () => stopAuditFlushTimer());
        await this.runStep('stopEntityIndexListeners', () =>
            DeviceCollector.stopEntityIndexListeners()
        );
        await this.runStep('AuditLogger.flush', () => flushAuditLog());
        await this.runStep('stopDeviceEventFlushTimer', () =>
            this.app.get(DeviceEventLogger)?.stopFlushTimer()
        );
        await this.runStep('DeviceEventLogger.flush', () =>
            this.app.get(DeviceEventLogger)?.flush()
        );
        await this.runStep('device ownership leases stop', async () => {
            await this.app
                .get(DeviceIdentityRuntime)
                ?.stopDeviceOwnershipHeartbeat();
        });
        // Drop-on-overflow during the final flush spills to Redis Streams via a
        // fire-and-forget hook — wait for those writes to land before redis quits.
        await this.runStep('audit overflow drain', () =>
            this.app.get(Audit)?.awaitInflightSpills()
        );

        clientDeviceUsageSampler?.stop();

        await this.runStep('authz version listener', () =>
            authzVersionListener?.stop()
        );
        // 5. Close pg pool last among storage so all earlier writes land.
        await this.runStep('postgres.shutdown', () => postgres.shutdown());
        await this.runStep('authz runtime shutdown', () =>
            shutdownAuthzRuntime()
        );

        // 6. Clear observability intervals + GC observer.
        await this.runStep('Observability.shutdown', () =>
            Observability.shutdown()
        );
        await this.runStep('tracing flush', () => Observability.stopTracing());

        // 7. Release device connections. Promise.resolve wrap future-proofs
        //    against an async destroy override.
        await this.runStep('device destroy', () =>
            Promise.all(
                DeviceCollector.getAll().map((shelly) =>
                    Promise.resolve(shelly.destroy({skipDeleteEvent: true}))
                )
            )
        );

        // 8. Release named leases before quitting Redis so peers can acquire.
        await this.runStep('leader gates stop', async () => {
            await this.app.get(LeaderGate)?.stopLeaderGates();
        });

        // 9. Quit Redis so subscriptions/BLOCKed reads release server-side.
        await this.runStep('redis disconnect', async () => {
            await shutdownSharedRedis();
        });

        // Clean shutdown reached the end; the watchdog is no longer needed.

        // Clean shutdown reached the end; the watchdog is no longer needed.
        clearTimeout(this.watchdog);
        // Give Node one tick to flush stdio before exit.
        setImmediate(() => process.exit(Number(process.exitCode ?? 0)));
    }
}

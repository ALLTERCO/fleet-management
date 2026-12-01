// The background workers boot starts once the web layer's data is ready.

import {Injectable} from '@nestjs/common';

import {EventJournal} from '../../modules/ai-assistant/application/services/ai/eventJournal';
import {AlertEngine} from '../../modules/alerts-notifications/application/services/AlertEngine';
import {persistIngressAudit as persistAudit} from '../../modules/device-connection/application/services/deviceIngress/ingressAuditBuffer';
import * as DeviceCollector from '../../modules/devices/application/services/DeviceCollector';
import {DevicePurgeWorker} from '../../modules/devices/application/workers/devicePurgeWorker';
import {SensorTotalsScheduler} from '../../modules/devices/application/workers/sensorTotalsScheduler';
import {EmLiveDebugCaptureService} from '../../modules/energy/application/services/emLiveDebugCapture';
import {EnergyOverrideLoader} from '../../modules/energy/application/services/energyOverrideLoader';
import {EnergyCostDayScheduler} from '../../modules/energy/application/workers/energyCostDayScheduler';
import {EnergyTotalsScheduler} from '../../modules/energy/application/workers/energyTotalsScheduler';
import {PatRevokeWorker} from '../../modules/identity-access/application/workers/user/patRevokeWorker';
import {OrganizationExportWorker} from '../../modules/organization-lifecycle/application/services/organizationExportJobs';
import {OrganizationDeletionWorker} from '../../modules/organization-lifecycle/application/workers/organizationDeletionWorker';
import {ReportExportTask} from '../../modules/reports/application/services/report/reportExportTask';
import {ClientDeviceUsageSampler} from '../../platform/observability/services/clientDeviceUsageSampler';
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
import {configRc, tuning} from '../wiring/config.wiring';
import {
    AccessRecheckWorker,
    CertificateExpiryMonitor,
    CertificatePushWorker,
    CredentialPushWorker,
    DeviceIngressCleanup,
    DeviceIngressRotationWorker,
    DeviceSeenFlusher,
    IngressAuditFlusher,
    IngressAuditStream
} from '../wiring/deviceConnection.wiring';
import {CustomKindGaugeScheduler} from '../wiring/devicesWorkers.wiring';
import {
    BaselineScheduler,
    EmCompletenessScheduler,
    LiveTariffPullScheduler
} from '../wiring/energy.wiring';
import {
    ScopedPatRetentionSweep,
    UserCacheSweep,
    ZitadelActionInboxWorker
} from '../wiring/identityAccess.wiring';
import {JobWorker} from '../wiring/organizationLifecycle.wiring';
import {UploadStagingCleanup} from '../wiring/placesDashboards.wiring';
import {ReportArtifactCleanup} from '../wiring/reports.wiring';
import {BluetoothProvenanceRetention} from '../wiring/virtualDevicesPorts.wiring';
import {ModuleLookup} from './appLookup';

@Injectable()
export class BackgroundWorkers {
    private readonly logger = getLogger();

    public constructor(private readonly app: ModuleLookup) {}

    /** Starts every scheduler, worker and drainer, in the order that the later ones depend on. */
    /** Starts every scheduler, worker and drainer, in the order that the later ones depend on. */
    public async start(): Promise<void> {
        const {app} = this;
        // Single consolidated TTL sweep for the 4 user/token caches.
        app.get(UserCacheSweep).start();
        app.get(ReportArtifactCleanup).start();
        app.get(UploadStagingCleanup).start();
        app.get(DevicePurgeWorker).start();
        app.get(EmCompletenessScheduler).start();
        app.get(EnergyCostDayScheduler).start();
        app.get(EnergyTotalsScheduler).start();
        app.get(SensorTotalsScheduler).start();
        app.get(EmLiveDebugCaptureService).start();
        app.get(BaselineScheduler).start();
        app.get(LiveTariffPullScheduler).start();
        await app.get(DeviceIngressCleanup).start();
        await app.get(BluetoothProvenanceRetention).start();
        await app.get(DeviceIngressRotationWorker).start();
        app.get(DeviceSeenFlusher).start();
        app.get(IngressAuditFlusher).start();
        if (!tuning.redis.disabled)
            app.get(IngressAuditStream).startIngressAuditDrainer(persistAudit);
        // FM-issued scoped PAT retention sweep.
        if (!tuning.redis.disabled) app.get(ScopedPatRetentionSweep).start();
        // Every process, not only a leader: each closes the sockets it holds.
        app.get(AccessRecheckWorker).start();
        app.get(CustomKindGaugeScheduler).start(
            tuning.observability.kindGaugePollMs
        );
        // After Redis install, so the leader gate is a real lease, not the null one.
        app.get(ClientDeviceUsageSampler).start();
        // Tier 1 cache must be warm before the first energy frame; failure
        // here would silently let tier 2 misclassify a row the operator
        // already overrode, so we surface and continue rather than swallow.
        try {
            await app.get(EnergyOverrideLoader).seedAllOverrides();
        } catch (e) {
            this.logger.error('Energy override seed failed at startup', {
                err: e
            });
        }
        app.get(OutboxWorker).registerReportExportHandler((payload) => {
            return app.get(ReportExportTask).runReportExportJob(payload);
        });
        await app.get(OutboxWorker).start(configRc.internalStorage);
        await app.get(McpOperationRecovery).start();
        app.get(EventJournal).start({
            connectedDevices: () => DeviceCollector.getAll().length
        });
        app.get(JournalDebugRefresh).start();
        await app.get(JobWorker).start();
        await app.get(CertificatePushWorker).start();
        await app.get(CredentialPushWorker).start();
        await app.get(PatRevokeWorker).start();
        await app.get(OrganizationExportWorker).start();
        await app.get(OrganizationDeletionWorker).start();
        await app.get(ZitadelActionInboxWorker).start();
        await app.get(CertificateExpiryMonitor).start();
        app.get(OAuthStatePruner).start();
        // Alert engine subscribes to device events + evaluates rules — must
        // come after all event publishers are live.
        app.get(AlertEngine).start();
        // Periodic sweep for time/absence kinds — needs the engine fire path live.
        app.get(RuleSweepScheduler).start();
        // The product watches its own counters and tells admins what to do.
        app.get(SystemHealthSweepWorker).start();
    }
}

// The Nest application: shared code, infrastructure and the refactored modules.
// Unrefactored code keeps its module singletons and reaches these modules
// through app's wiring.

import {type DynamicModule, Module} from '@nestjs/common';
import {ModuleRef} from '@nestjs/core';

import {AiAssistantModule} from '../modules/ai-assistant/ai-assistant.module';
import {McpRoutes} from '../modules/ai-assistant/application/services/web/routes/mcp';
import {AlertsNotificationsModule} from '../modules/alerts-notifications/alerts-notifications.module';
import {LegacyHeaderSecrets} from '../modules/alerts-notifications/application/services/notification/legacyHeaderSecrets';
import {OauthEmail} from '../modules/alerts-notifications/application/services/web/routes/oauthEmail';
import {AlertsNotificationsProviderReceiptsFacade} from '../modules/alerts-notifications/public/facade/alertsNotifications.providerReceipts.facade';
import {AuditDownloadController} from '../modules/audit/api/controllers/auditDownload.controller';
import {Audit, AuditModule} from '../modules/audit/audit.module';
import {AutomationHooksRoutes} from '../modules/automation/application/services/web/routes/automationHooks';
import {NodeRedProxyRoutes} from '../modules/automation/application/services/web/routes/nodeRedProxy';
import {AutomationModule} from '../modules/automation/automation.module';
import MdnsComponent from '../modules/device-components/application/services/component/MdnsComponent';
import {DeviceComponentsModule} from '../modules/device-components/device-components.module';
import {CredentialDigestCrypto} from '../modules/device-connection/application/services/credential/digestCrypto';
import {ConnectionRegistry} from '../modules/device-connection/application/services/deviceIngress/connectionRegistry';
import {AutoAdmitFinalize} from '../modules/device-connection/application/services/discovery/autoAdmitFinalize';
import {DeviceConnectionModule} from '../modules/device-connection/device-connection.module';
import {DevicesModule} from '../modules/devices/devices.module';
import {DevicesRegistryFacade} from '../modules/devices/public/facade/devices.registry.facade';
import {EnergyRevision} from '../modules/energy/application/services/energyRevision';
import {EnergyModule} from '../modules/energy/energy.module';
import {FirmwareModule} from '../modules/firmware/firmware.module';
import {GroupPolicySeed} from '../modules/identity-access/application/services/groupPolicySeed';
import {ZitadelActionsRoutes} from '../modules/identity-access/application/services/web/routes/zitadelActions';
import {ScopedTokenAuth} from '../modules/identity-access/application/services/web/scopedTokenAuth';
import {IdentityAccessModule} from '../modules/identity-access/identity-access.module';
import {DeviceGuiAttestation} from '../modules/integrations/application/services/web/deviceGuiAttestation';
import {DeviceGuiDiagnostics} from '../modules/integrations/application/services/web/deviceGuiDiagnostics';
import {DeviceGuiOrigin} from '../modules/integrations/application/services/web/deviceGuiOrigin';
import {DeviceGuiSession} from '../modules/integrations/application/services/web/deviceGuiSession';
import {ApiDocsRoutes} from '../modules/integrations/application/services/web/routes/apiDocs';
import {DeviceProxyRoutes} from '../modules/integrations/application/services/web/routes/device-proxy';
import {ProviderReceiptsRoutes} from '../modules/integrations/application/services/web/routes/providerReceipts';
import {TariffLivePushRoutes} from '../modules/integrations/application/services/web/routes/tariffLivePush';
import {IntegrationsModule} from '../modules/integrations/integrations.module';
import {OperationsModule} from '../modules/operations/operations.module';
import {OrganizationModule} from '../modules/organization/organization.module';
import {BackupComponent} from '../modules/organization-lifecycle/application/services/component/backupComponent';
import {BackupImport} from '../modules/organization-lifecycle/application/services/web/routes/backupImport';
import {OrganizationDeletionStatus} from '../modules/organization-lifecycle/application/services/web/routes/organizationDeletionStatus';
import {OrganizationExportRoutes} from '../modules/organization-lifecycle/application/services/web/routes/organizationExport';
import {OrganizationDeletionWorker} from '../modules/organization-lifecycle/application/workers/organizationDeletionWorker';
import {OrganizationLifecycleModule} from '../modules/organization-lifecycle/organization-lifecycle.module';
import {GeoReference} from '../modules/places-dashboards/application/services/geocoding/geocoding';
import {MediaAssetLibrary} from '../modules/places-dashboards/application/services/mediaAssetLibrary';
import {AssetUploadRoutes} from '../modules/places-dashboards/application/services/web/routes/assetUploadRoutes';
import {EmailAssetsRoutes} from '../modules/places-dashboards/application/services/web/routes/emailAssetsRoutes';
import {FloorPlanUploadRoutes} from '../modules/places-dashboards/application/services/web/routes/floorPlanUploadRoutes';
import {GrafanaAlertWebhookRoutes} from '../modules/places-dashboards/application/services/web/routes/grafanaAlertWebhookRoutes';
import {GrafanaProxyHandler} from '../modules/places-dashboards/application/services/web/routes/grafanaProxyHandler';
import {GrafanaRoutes} from '../modules/places-dashboards/application/services/web/routes/grafanaRoutes';
import {MediaRoutes} from '../modules/places-dashboards/application/services/web/routes/mediaRoutes';
import {UploadAssetRoutes} from '../modules/places-dashboards/application/services/web/routes/uploadAssetsRoutes';
import {UploadAssetResolver} from '../modules/places-dashboards/application/services/web/uploadAssetResolver';
import {PlacesDashboardsModule} from '../modules/places-dashboards/places-dashboards.module';
import {ReportsModule} from '../modules/reports/reports.module';
import {VirtualDeviceProfileSeeder} from '../modules/virtual-devices/application/services/virtualDeviceProfileSeeder';
import {VirtualDevicesModule} from '../modules/virtual-devices/virtual-devices.module';
import {PlatformConfigModule} from '../platform/config/config.module';
import {GrafanaSetup} from '../platform/config/grafana';
import {DatabaseModule} from '../platform/database/database.module';
import {ObservabilityModule} from '../platform/observability/observability.module';
import {ClientDeviceUsageSampler} from '../platform/observability/services/clientDeviceUsageSampler';
import {RedisModule} from '../platform/redis/redis.module';
import {StreamHealthMonitor} from '../platform/redis/services/redisStreamHealthMonitor.service';
import {RpcCoreModule} from '../platform/rpc/rpc-core.module';
import {Registry} from '../platform/rpc/services/Registry';
import {SharedModule} from '../platform/shared/shared.module';
import {ClientConnections} from '../platform/web/services/ws/webClientConnections.service';
import {SessionSnapshotStore} from '../platform/web/services/ws/webSessionSnapshot.service';
import {WebModule} from '../platform/web/web.module';
import {ModuleLookup} from './boot/appLookup';
import {AppShutdown} from './boot/appShutdown';
import {AppStartup} from './boot/appStartup';
import {BackgroundWorkers} from './boot/backgroundWorkers';
import {BootGuard} from './boot/bootGuard';
import {type AppBootStepFunctions, AppBootSteps} from './boot/bootSteps';
import {
    LEGACY_BOOT_STEP_FUNCTIONS,
    type LegacyBootStepFunctions,
    LegacyBootSteps
} from './boot/legacyBootSteps';
import {LegacyPortSlots} from './boot/legacyPortSlots';
import {RpcRegistration} from './boot/rpcRegistration';
import {SessionSnapshotRestore} from './boot/sessionSnapshotRestore';
import {InfraModule} from './infra/infra.module';
import {AppPortsModule} from './ports.module';
import {wireAlertsNotificationsPorts} from './wiring/alertsNotificationsPorts.wiring';
import {wireAuditPorts} from './wiring/auditPorts.wiring';
import {EditorSession} from './wiring/automation.wiring';
import {
    DeviceIdentityRuntime,
    DeviceSnapshot,
    DeviceTrustCache,
    ShellyMessageHandler,
    WaitingRoom
} from './wiring/deviceConnection.wiring';
import {
    DeviceEventLogger,
    StatusProjection,
    WriteDeviceEventRow
} from './wiring/devices.wiring';
import {wireDevicesComponentPorts} from './wiring/devicesComponentPorts.wiring';
import {wireDevicesConnectionPorts} from './wiring/devicesConnectionPorts.wiring';
import {wireDevicesStatusPorts} from './wiring/devicesStatusPorts.wiring';
import {
    DeviceEventDrainer,
    IngestDrainer,
    SensorCaptureDrainer,
    SnapshotDrainer,
    StatusDrainer
} from './wiring/devicesWorkers.wiring';
import {
    EmStatsOverflowDrainer,
    EmSyncDrainer,
    EnergyRollup,
    EnergyRollupWorkers
} from './wiring/energy.wiring';
import {wireEnergyPorts} from './wiring/energyPorts.wiring';
import {FirmwareWebModule} from './wiring/firmwareWeb/firmware.web.module';
import {
    AuthzVersionListener,
    wireIdentityAccessPorts
} from './wiring/identityAccess.wiring';
import {IdentityAccessWebModule} from './wiring/identityAccessWeb.module';
import {wireOrganizationPorts} from './wiring/organizationPorts.wiring';
import {wirePlacesDashboardsPorts} from './wiring/placesDashboardsPorts.wiring';
import {wireVirtualDevicesPorts} from './wiring/virtualDevicesPorts.wiring';
import {WebRoutes} from './wiring/webRoutes.wiring';

@Module({})
export class AppModule {
    /**
     * The application. The ports are filled here, before Nest builds any
     * provider, so boot steps that run identity-access or audit code find
     * them; the ones that need a provider read it from the module graph.
     */
    public static register(
        steps: AppBootStepFunctions = new AppBootSteps()
    ): DynamicModule {
        wireIdentityAccessPorts();
        wireAuditPorts();
        wireOrganizationPorts();
        wireDevicesConnectionPorts();
        wireDevicesStatusPorts();
        wirePlacesDashboardsPorts();
        let resolveLookup: (found: ModuleLookup) => void = () => {};
        const context = new Promise<ModuleLookup>((resolve) => {
            resolveLookup = resolve;
        });
        wireAlertsNotificationsPorts(context);
        wireDevicesComponentPorts(context);
        wireEnergyPorts(wireVirtualDevicesPorts(context));
        return {
            module: AppModule,
            imports: [
                SharedModule,
                PlatformConfigModule,
                DatabaseModule,
                ObservabilityModule,
                RedisModule,
                WebModule,
                InfraModule,
                IdentityAccessModule,
                IdentityAccessWebModule,
                AppPortsModule,
                RpcCoreModule,
                FirmwareModule,
                FirmwareWebModule,
                AuditModule,
                OrganizationModule,
                DevicesModule,
                DeviceConnectionModule,
                VirtualDevicesModule,
                ReportsModule,
                PlacesDashboardsModule,
                OperationsModule,
                EnergyModule,
                AutomationModule,
                AlertsNotificationsModule,
                OrganizationLifecycleModule,
                AiAssistantModule,
                IntegrationsModule,
                DeviceComponentsModule
            ],
            // The scoped token auth is app layer, so app provides it, not IdentityAccessModule (a feature);
            // the web guards come from IdentityAccessWebModule.
            providers: [
                // Runs the pre-Nest checks while Nest builds the providers, before any module hook.
                {provide: BootGuard, useFactory: () => BootGuard.arm()},
                // Finds a provider anywhere in the module graph; the wiring above waits for it.
                {
                    provide: ModuleLookup,
                    useFactory: (moduleRef: ModuleRef) => {
                        const found = new ModuleLookup(moduleRef);
                        resolveLookup(found);
                        return found;
                    },
                    inject: [ModuleRef]
                },
                // Boot after the modules' own, and the stop in order; both read the module graph.
                AppStartup,
                AppShutdown,
                RpcRegistration,
                BackgroundWorkers,
                SessionSnapshotRestore,
                ScopedTokenAuth,
                // The Node-RED webhook routes (services/web/) are app layer; WebRoutes mounts them.
                AutomationHooksRoutes,
                // The Node-RED editor proxy (services/web/) is app layer; WebRoutes and the web start use it.
                NodeRedProxyRoutes,
                {
                    provide: LEGACY_BOOT_STEP_FUNCTIONS,
                    useFactory: (
                        statusDrainer: StatusDrainer,
                        ingestDrainer: IngestDrainer,
                        authzVersionListener: AuthzVersionListener,
                        emSyncDrainer: EmSyncDrainer,
                        emStatsOverflowDrainer: EmStatsOverflowDrainer,
                        energyRollupWorkers: EnergyRollupWorkers,
                        snapshotDrainer: SnapshotDrainer,
                        eventDrainer: DeviceEventDrainer,
                        sensorCaptureDrainer: SensorCaptureDrainer,
                        groupPolicySeed: GroupPolicySeed,
                        editorSession: EditorSession,
                        legacyHeaderSecrets: LegacyHeaderSecrets,
                        geoReference: GeoReference,
                        virtualDeviceProfileSeeder: VirtualDeviceProfileSeeder,
                        organizationDeletionWorker: OrganizationDeletionWorker,
                        autoAdmitFinalize: AutoAdmitFinalize,
                        energyRevision: EnergyRevision,
                        energyRollup: EnergyRollup,
                        connectionRegistry: ConnectionRegistry,
                        statusProjection: StatusProjection,
                        writeDeviceEventRow: WriteDeviceEventRow,
                        deviceEventLogger: DeviceEventLogger,
                        identityRuntime: DeviceIdentityRuntime,
                        trustCache: DeviceTrustCache,
                        deviceSnapshot: DeviceSnapshot,
                        waitingRoom: WaitingRoom,
                        messageHandler: ShellyMessageHandler,
                        mediaAssetLibrary: MediaAssetLibrary,
                        backupComponent: BackupComponent,
                        audit: Audit,
                        clientConnections: ClientConnections,
                        registry: Registry,
                        credentialDigestCrypto: CredentialDigestCrypto,
                        streamHealth: StreamHealthMonitor
                    ): LegacyBootStepFunctions => ({
                        installOrganizationDeletion: (firmware) =>
                            steps.installOrganizationDeletion(
                                backupComponent,
                                firmware,
                                organizationDeletionWorker,
                                (organizationId) =>
                                    steps.closeOrganizationConnections(
                                        connectionRegistry,
                                        clientConnections,
                                        organizationId
                                    )
                            ),
                        restoreOrganizations: () =>
                            steps.restoreOrganizations(
                                organizationDeletionWorker
                            ),
                        runStartupDataTasks: () =>
                            steps.runStartupDataTasks(
                                authzVersionListener,
                                groupPolicySeed,
                                legacyHeaderSecrets,
                                virtualDeviceProfileSeeder,
                                credentialDigestCrypto
                            ),
                        initRedisAndDrainers: () =>
                            steps.initRedisAndDrainers(
                                statusDrainer,
                                authzVersionListener,
                                emSyncDrainer,
                                emStatsOverflowDrainer,
                                snapshotDrainer,
                                editorSession,
                                energyRevision,
                                energyRollup,
                                statusProjection,
                                identityRuntime,
                                trustCache,
                                deviceSnapshot,
                                mediaAssetLibrary,
                                audit,
                                clientConnections,
                                registry,
                                streamHealth
                            ),
                        armInProcessCaches: () =>
                            steps.armInProcessCaches(
                                eventDrainer,
                                sensorCaptureDrainer,
                                autoAdmitFinalize,
                                writeDeviceEventRow,
                                deviceEventLogger,
                                identityRuntime,
                                waitingRoom
                            ),
                        startIngestReplay: () =>
                            steps.startIngestReplay(ingestDrainer),
                        seedEmSyncQueue: () =>
                            steps.seedEmSyncQueue(messageHandler),
                        applyEnergyHeldCorrection: () =>
                            steps.applyEnergyHeldCorrection(
                                energyRollupWorkers
                            ),
                        primeGeoReferenceCaches: () =>
                            steps.primeGeoReferenceCaches(geoReference)
                    }),
                    inject: [
                        StatusDrainer,
                        IngestDrainer,
                        AuthzVersionListener,
                        EmSyncDrainer,
                        EmStatsOverflowDrainer,
                        EnergyRollupWorkers,
                        SnapshotDrainer,
                        DeviceEventDrainer,
                        SensorCaptureDrainer,
                        GroupPolicySeed,
                        EditorSession,
                        LegacyHeaderSecrets,
                        GeoReference,
                        VirtualDeviceProfileSeeder,
                        OrganizationDeletionWorker,
                        AutoAdmitFinalize,
                        EnergyRevision,
                        EnergyRollup,
                        ConnectionRegistry,
                        StatusProjection,
                        WriteDeviceEventRow,
                        DeviceEventLogger,
                        DeviceIdentityRuntime,
                        DeviceTrustCache,
                        DeviceSnapshot,
                        WaitingRoom,
                        ShellyMessageHandler,
                        MediaAssetLibrary,
                        BackupComponent,
                        Audit,
                        ClientConnections,
                        Registry,
                        CredentialDigestCrypto,
                        StreamHealthMonitor
                    ]
                },
                LegacyBootSteps,
                // Fills the module slots with the Nest-built port adapters while the context is built.
                LegacyPortSlots,
                // The mDNS RPC component sits in device-components, which has no module yet: app provides it over device-connection's Mdns.
                MdnsComponent,
                // The web route files are app layer too, so app provides them and their list.
                GrafanaAlertWebhookRoutes,
                AssetUploadRoutes,
                EmailAssetsRoutes,
                FloorPlanUploadRoutes,
                MediaRoutes,
                BackupImport,
                AuditDownloadController,
                OrganizationDeletionStatus,
                OrganizationExportRoutes,
                UploadAssetResolver,
                UploadAssetRoutes,
                GrafanaProxyHandler,
                GrafanaRoutes,
                ProviderReceiptsRoutes,
                AlertsNotificationsProviderReceiptsFacade,
                TariffLivePushRoutes,
                ApiDocsRoutes,
                DeviceGuiDiagnostics,
                DeviceGuiAttestation,
                DeviceGuiSession,
                DeviceGuiOrigin,
                DeviceProxyRoutes,
                // Stateless forwarder to devices' registry; DeviceProxyRoutes takes it.
                DevicesRegistryFacade,
                ZitadelActionsRoutes,
                OauthEmail,
                McpRoutes,
                WebRoutes,
                // Started at boot after Redis install and stopped at shutdown by the app boot.
                ClientDeviceUsageSampler,
                // Provisions Grafana at boot; the app boot runs it after the context is built.
                GrafanaSetup,
                // Session snapshot file: the app boot restores it at boot and writes it at shutdown.
                SessionSnapshotStore
            ]
        };
    }
}

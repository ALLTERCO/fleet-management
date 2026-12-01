// Fills the refactored modules' ports with adapters over unrefactored code.
import {Global, Module, type Provider} from '@nestjs/common';

import {AiAssistantModule} from '../modules/ai-assistant/ai-assistant.module';
import {AlertsNotificationsModule} from '../modules/alerts-notifications/alerts-notifications.module';
import {
    AuditAccess,
    AuditCallContext,
    NodeRedSender
} from '../modules/audit/audit.module';
import {AutomationModule} from '../modules/automation/automation.module';
import {DeviceConnectionModule} from '../modules/device-connection/device-connection.module';
import {DeviceConnectionDevices} from '../modules/device-connection/public/ports/deviceConnection.devices.port';
import {DeviceConnectionEmStatsWrite} from '../modules/device-connection/public/ports/deviceConnection.emStatsWrite.port';
import {DeviceConnectionEnergyCapture} from '../modules/device-connection/public/ports/deviceConnection.energyCapture.port';
import {DeviceConnectionEnergyLiveQueues} from '../modules/device-connection/public/ports/deviceConnection.energyLiveQueues.port';
import {DevicesModule} from '../modules/devices/devices.module';
import {DevicesAccessWatch} from '../modules/devices/public/ports/devices.accessWatch.port';
import {DevicesBluetoothPromotion} from '../modules/devices/public/ports/devices.bluetoothPromotion.port';
import {DevicesBluetoothStatusRoutes} from '../modules/devices/public/ports/devices.bluetoothStatusRoutes.port';
import {DevicesBluetoothTelemetry} from '../modules/devices/public/ports/devices.bluetoothTelemetry.port';
import {DevicesDebugToggles} from '../modules/devices/public/ports/devices.debugToggles.port';
import {DevicesDeviceLifecycle} from '../modules/devices/public/ports/devices.deviceLifecycle.port';
import {DevicesDeviceRemovalCaches} from '../modules/devices/public/ports/devices.deviceRemovalCaches.port';
import {DevicesEnergySensorReads} from '../modules/devices/public/ports/devices.energySensorReads.port';
import {DevicesEvents} from '../modules/devices/public/ports/devices.events.port';
import {DevicesDeviceFence} from '../modules/devices/public/ports/devices.fence.port';
import {DevicesJournalRule} from '../modules/devices/public/ports/devices.journalRule.port';
import {DevicesReplacement} from '../modules/devices/public/ports/devices.replacement.port';
import {DevicesRetiredDevices} from '../modules/devices/public/ports/devices.retiredDevices.port';
import {DevicesRuntimeMessages} from '../modules/devices/public/ports/devices.runtimeMessages.port';
import {DevicesStatusEnergy} from '../modules/devices/public/ports/devices.statusEnergy.port';
import {DevicesStatusVirtualProjection} from '../modules/devices/public/ports/devices.statusVirtualProjection.port';
import {EnergyModule} from '../modules/energy/energy.module';
import {EnergyBillCounterHoldAlerts} from '../modules/energy/public/ports/energy.billCounterHoldAlerts.port';
import {EnergyDashboardCarbon} from '../modules/energy/public/ports/energy.dashboardCarbon.port';
import {EnergyReportPricing} from '../modules/energy/public/ports/energy.reportPricing.port';
import {IdentityAccessModule} from '../modules/identity-access/identity-access.module';
import {AssetFiles} from '../modules/identity-access/public/ports/identityAccess.assetFiles.port';
import {AutomationRules} from '../modules/identity-access/public/ports/identityAccess.automationRules.port';
import {DeviceAdmin} from '../modules/identity-access/public/ports/identityAccess.deviceAdmin.port';
import {IntegrationsModule} from '../modules/integrations/integrations.module';
import {OrganizationLifecycleRequests} from '../modules/organization/public/ports/organization.lifecycleRequests.port';
import {OrganizationMcpPolicyCache} from '../modules/organization/public/ports/organization.mcpPolicyCache.port';
import {OrganizationLifecycleModule} from '../modules/organization-lifecycle/organization-lifecycle.module';
import {OrganizationLifecycleBackupFailureAlerts} from '../modules/organization-lifecycle/public/ports/organizationLifecycle.backupFailureAlerts.port';
import {PlacesDashboardsModule} from '../modules/places-dashboards/places-dashboards.module';
import {PlacesDashboardsGrafanaAlerts} from '../modules/places-dashboards/public/ports/placesDashboards.grafanaAlerts.port';
import {DashboardCarbonContext} from '../modules/reports/application/services/report/dashboardCarbonContext';
import {ReportsModule} from '../modules/reports/reports.module';
import {VirtualDevicesModule} from '../modules/virtual-devices/virtual-devices.module';
import {CallerFactory} from '../platform/rpc/callerFactory';
import {
    PermissionPolicy,
    RpcCallPolicy,
    RpcTransportLimits
} from '../platform/rpc/types/rpcPorts';
import {AuditAccessAdapter} from './adapters/auditAccess.adapter';
import {AuditCallContextAdapter} from './adapters/auditCallContext.adapter';
import {AuditNodeRedSenderAdapter} from './adapters/auditNodeRedSender.adapter';
import {CallerFactoryAdapter} from './adapters/callerFactory.adapter';
import {DeviceConnectionEmStatsWriteAdapter} from './adapters/deviceConnectionEmStatsWrite.adapter';
import {DeviceConnectionEnergyCaptureAdapter} from './adapters/deviceConnectionEnergyCapture.adapter';
import {DeviceConnectionEnergyLiveQueuesAdapter} from './adapters/deviceConnectionEnergyLiveQueues.adapter';
import {DevicesConnectionAccessWatchAdapter} from './adapters/devicesConnectionAccessWatch.adapter';
import {DevicesConnectionDeviceFenceAdapter} from './adapters/devicesConnectionDeviceFence.adapter';
import {DevicesConnectionJournalRuleAdapter} from './adapters/devicesConnectionJournalRule.adapter';
import {DevicesConnectionRetiredDevicesAdapter} from './adapters/devicesConnectionRetiredDevices.adapter';
import {DevicesDebugTogglesAdapter} from './adapters/devicesDebugToggles.adapter';
import {DevicesDeviceLifecycleAdapter} from './adapters/devicesDeviceLifecycle.adapter';
import {DevicesDeviceRemovalCachesAdapter} from './adapters/devicesDeviceRemovalCaches.adapter';
import {DevicesEnergySensorReadsAdapter} from './adapters/devicesEnergySensorReads.adapter';
import {DevicesEventsAdapter} from './adapters/devicesEvents.adapter';
import {DevicesRuntimeBluetoothPromotionAdapter} from './adapters/devicesRuntimeBluetoothPromotion.adapter';
import {DevicesRuntimeBluetoothStatusRoutesAdapter} from './adapters/devicesRuntimeBluetoothStatusRoutes.adapter';
import {DevicesRuntimeBluetoothTelemetryAdapter} from './adapters/devicesRuntimeBluetoothTelemetry.adapter';
import {DevicesRuntimeMessagesAdapter} from './adapters/devicesRuntimeMessages.adapter';
import {DevicesRuntimeReplacementAdapter} from './adapters/devicesRuntimeReplacement.adapter';
import {DevicesStatusEnergyAdapter} from './adapters/devicesStatusEnergy.adapter';
import {DevicesStatusVirtualProjectionAdapter} from './adapters/devicesStatusVirtualProjection.adapter';
import {EnergyBillCounterHoldAlertsAdapter} from './adapters/energyBillCounterHoldAlerts.adapter';
import {EnergyReportPricingAdapter} from './adapters/energyReportPricing.adapter';
import {IdentityAccessAssetFilesAdapter} from './adapters/identityAccessAssetFiles.adapter';
import {IdentityAccessAutomationRulesAdapter} from './adapters/identityAccessAutomationRules.adapter';
import {IdentityAccessDeviceAdminAdapter} from './adapters/identityAccessDeviceAdmin.adapter';
import {OrganizationLifecycleBackupFailureAlertsAdapter} from './adapters/organizationLifecycleBackupFailureAlerts.adapter';
import {OrganizationLifecycleRequestsAdapter} from './adapters/organizationLifecycleRequests.adapter';
import {OrganizationMcpPolicyCacheAdapter} from './adapters/organizationMcpPolicyCache.adapter';
import {PermissionPolicyAdapter} from './adapters/permissionPolicy.adapter';
import {PlacesDashboardsGrafanaAlertsAdapter} from './adapters/placesDashboardsGrafanaAlerts.adapter';
import {PlatformSourcesAdapter} from './adapters/platformSources.adapter';
import {RpcCallPolicyAdapter} from './adapters/rpcCallPolicy.adapter';
import {RpcTransportLimitsAdapter} from './adapters/rpcTransportLimits.adapter';
import {DeviceConnectionDevicesAdapter} from './boot/deviceConnectionDevices.adapter';

const PORTS: Provider[] = [
    PermissionPolicyAdapter,
    RpcCallPolicyAdapter,
    RpcTransportLimitsAdapter,
    {provide: PermissionPolicy, useExisting: PermissionPolicyAdapter},
    {provide: RpcCallPolicy, useExisting: RpcCallPolicyAdapter},
    {provide: RpcTransportLimits, useExisting: RpcTransportLimitsAdapter},
    AuditAccessAdapter,
    AuditCallContextAdapter,
    PlatformSourcesAdapter,
    {provide: AuditAccess, useExisting: AuditAccessAdapter},
    {provide: AuditCallContext, useExisting: AuditCallContextAdapter},
    CallerFactoryAdapter,
    {provide: CallerFactory, useExisting: CallerFactoryAdapter},
    PlacesDashboardsGrafanaAlertsAdapter,
    EnergyBillCounterHoldAlertsAdapter,
    DevicesConnectionRetiredDevicesAdapter,
    OrganizationLifecycleBackupFailureAlertsAdapter,
    {
        provide: PlacesDashboardsGrafanaAlerts,
        useExisting: PlacesDashboardsGrafanaAlertsAdapter
    },
    {
        provide: EnergyBillCounterHoldAlerts,
        useExisting: EnergyBillCounterHoldAlertsAdapter
    },
    {
        provide: DevicesRetiredDevices,
        useExisting: DevicesConnectionRetiredDevicesAdapter
    },
    {
        provide: OrganizationLifecycleBackupFailureAlerts,
        useExisting: OrganizationLifecycleBackupFailureAlertsAdapter
    },
    DeviceConnectionEnergyCaptureAdapter,
    DeviceConnectionEmStatsWriteAdapter,
    DeviceConnectionDevicesAdapter,
    {
        provide: DeviceConnectionDevices,
        useExisting: DeviceConnectionDevicesAdapter
    },
    DeviceConnectionEnergyLiveQueuesAdapter,
    {
        provide: DeviceConnectionEnergyCapture,
        useExisting: DeviceConnectionEnergyCaptureAdapter
    },
    {
        provide: DeviceConnectionEmStatsWrite,
        useExisting: DeviceConnectionEmStatsWriteAdapter
    },
    {
        provide: DeviceConnectionEnergyLiveQueues,
        useExisting: DeviceConnectionEnergyLiveQueuesAdapter
    },
    DevicesEventsAdapter,
    DevicesConnectionJournalRuleAdapter,
    OrganizationLifecycleRequestsAdapter,
    AuditNodeRedSenderAdapter,
    {provide: DevicesEvents, useExisting: DevicesEventsAdapter},
    {
        provide: DevicesJournalRule,
        useExisting: DevicesConnectionJournalRuleAdapter
    },
    {
        provide: OrganizationLifecycleRequests,
        useExisting: OrganizationLifecycleRequestsAdapter
    },
    {provide: NodeRedSender, useExisting: AuditNodeRedSenderAdapter},
    DevicesEnergySensorReadsAdapter,
    EnergyReportPricingAdapter,
    {
        provide: DevicesEnergySensorReads,
        useExisting: DevicesEnergySensorReadsAdapter
    },
    {provide: EnergyReportPricing, useExisting: EnergyReportPricingAdapter},
    {
        // Reports' dashboard carbon read, which keeps its org check on the dashboard.
        provide: EnergyDashboardCarbon,
        inject: [DashboardCarbonContext],
        useFactory: (
            dashboardCarbon: DashboardCarbonContext
        ): EnergyDashboardCarbon => ({
            loadDashboardOverrides: (dashboardId, orgId) =>
                dashboardCarbon.fetchDashboardCarbonOverrides(
                    dashboardId,
                    orgId
                )
        })
    },
    DevicesDebugTogglesAdapter,
    DevicesDeviceRemovalCachesAdapter,
    DevicesStatusEnergyAdapter,
    {provide: DevicesDebugToggles, useExisting: DevicesDebugTogglesAdapter},
    {
        provide: DevicesDeviceRemovalCaches,
        useExisting: DevicesDeviceRemovalCachesAdapter
    },
    {provide: DevicesStatusEnergy, useExisting: DevicesStatusEnergyAdapter},
    DevicesRuntimeBluetoothTelemetryAdapter,
    DevicesRuntimeBluetoothStatusRoutesAdapter,
    DevicesStatusVirtualProjectionAdapter,
    IdentityAccessAutomationRulesAdapter,
    IdentityAccessAssetFilesAdapter,
    {provide: AssetFiles, useExisting: IdentityAccessAssetFilesAdapter},
    IdentityAccessDeviceAdminAdapter,
    {provide: DeviceAdmin, useExisting: IdentityAccessDeviceAdminAdapter},
    OrganizationMcpPolicyCacheAdapter,
    {
        provide: OrganizationMcpPolicyCache,
        useExisting: OrganizationMcpPolicyCacheAdapter
    },
    {
        provide: AutomationRules,
        useExisting: IdentityAccessAutomationRulesAdapter
    },
    {
        provide: DevicesBluetoothTelemetry,
        useExisting: DevicesRuntimeBluetoothTelemetryAdapter
    },
    {
        provide: DevicesBluetoothStatusRoutes,
        useExisting: DevicesRuntimeBluetoothStatusRoutesAdapter
    },
    {
        provide: DevicesStatusVirtualProjection,
        useExisting: DevicesStatusVirtualProjectionAdapter
    },
    DevicesConnectionAccessWatchAdapter,
    DevicesConnectionDeviceFenceAdapter,
    DevicesDeviceLifecycleAdapter,
    DevicesRuntimeReplacementAdapter,
    DevicesRuntimeMessagesAdapter,
    DevicesRuntimeBluetoothPromotionAdapter,
    {
        provide: DevicesAccessWatch,
        useExisting: DevicesConnectionAccessWatchAdapter
    },
    {
        provide: DevicesDeviceFence,
        useExisting: DevicesConnectionDeviceFenceAdapter
    },
    {
        provide: DevicesDeviceLifecycle,
        useExisting: DevicesDeviceLifecycleAdapter
    },
    {
        provide: DevicesReplacement,
        useExisting: DevicesRuntimeReplacementAdapter
    },
    {
        provide: DevicesRuntimeMessages,
        useExisting: DevicesRuntimeMessagesAdapter
    },
    {
        provide: DevicesBluetoothPromotion,
        useExisting: DevicesRuntimeBluetoothPromotionAdapter
    }
];

/** Global so a module injects its ports without importing app, the top layer. */
@Global()
@Module({
    imports: [
        AiAssistantModule,
        IdentityAccessModule,
        DeviceConnectionModule,
        AlertsNotificationsModule,
        DevicesModule,
        OrganizationLifecycleModule,
        AutomationModule,
        EnergyModule,
        IntegrationsModule,
        PlacesDashboardsModule,
        ReportsModule,
        VirtualDevicesModule
    ],
    providers: PORTS,
    exports: [
        PermissionPolicy,
        RpcCallPolicy,
        RpcTransportLimits,
        AuditAccess,
        AuditCallContext,
        CallerFactory,
        PlacesDashboardsGrafanaAlerts,
        EnergyBillCounterHoldAlerts,
        DevicesRetiredDevices,
        OrganizationLifecycleBackupFailureAlerts,
        DeviceConnectionEnergyCapture,
        DeviceConnectionEmStatsWrite,
        DeviceConnectionDevices,
        DeviceConnectionEnergyLiveQueues,
        DevicesEvents,
        DevicesJournalRule,
        OrganizationLifecycleRequests,
        NodeRedSender,
        DevicesEnergySensorReads,
        EnergyReportPricing,
        EnergyDashboardCarbon,
        DevicesDebugToggles,
        DevicesDeviceRemovalCaches,
        DevicesStatusEnergy,
        DevicesBluetoothTelemetry,
        DevicesBluetoothStatusRoutes,
        DevicesStatusVirtualProjection,
        DevicesAccessWatch,
        DevicesDeviceFence,
        DevicesDeviceLifecycle,
        DevicesReplacement,
        DevicesRuntimeMessages,
        DevicesBluetoothPromotion,
        AutomationRules,
        AssetFiles,
        DeviceAdmin,
        OrganizationMcpPolicyCache
    ]
})
export class AppPortsModule {}

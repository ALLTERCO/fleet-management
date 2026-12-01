// Temporary bridge: fills the slots of modules that still read a port through
// a setter with the adapters Nest builds. The constructor runs while Nest
// builds the context, so the slots are set before any onModuleInit. A setter
// call leaves when its module takes the port by constructor.
import {Injectable} from '@nestjs/common';

import {
    NodeRedSender,
    setNodeRedSender
} from '../../modules/audit/audit.module';
import {
    setDeviceConnectionDevices,
    setDeviceConnectionEmStatsWrite,
    setDeviceConnectionEnergyCapture,
    setDeviceConnectionEnergyLiveQueues
} from '../../modules/device-connection/device-connection.module';
import {DeviceConnectionDevices} from '../../modules/device-connection/public/ports/deviceConnection.devices.port';
import {DeviceConnectionEmStatsWrite} from '../../modules/device-connection/public/ports/deviceConnection.emStatsWrite.port';
import {DeviceConnectionEnergyCapture} from '../../modules/device-connection/public/ports/deviceConnection.energyCapture.port';
import {DeviceConnectionEnergyLiveQueues} from '../../modules/device-connection/public/ports/deviceConnection.energyLiveQueues.port';
import {setDevicesBluetoothPromotion} from '../../modules/devices/application/services/ports/bluetoothPromotion.slot';
import {setDevicesBluetoothStatusRoutes} from '../../modules/devices/application/services/ports/bluetoothStatusRoutes.slot';
import {setDevicesBluetoothTelemetry} from '../../modules/devices/application/services/ports/bluetoothTelemetry.slot';
import {setDevicesEvents} from '../../modules/devices/application/services/ports/events.slot';
import {setDevicesRuntimeMessages} from '../../modules/devices/application/services/ports/runtimeMessages.slot';
import {
    setDevicesAccessWatch,
    setDevicesDebugToggles,
    setDevicesDeviceFence,
    setDevicesDeviceLifecycle,
    setDevicesDeviceRemovalCaches,
    setDevicesEnergySensorReads,
    setDevicesJournalRule,
    setDevicesReplacement,
    setDevicesRetiredDevices,
    setDevicesStatusEnergy,
    setDevicesStatusVirtualProjection
} from '../../modules/devices/devices.module';
import {DevicesAccessWatch} from '../../modules/devices/public/ports/devices.accessWatch.port';
import {DevicesBluetoothPromotion} from '../../modules/devices/public/ports/devices.bluetoothPromotion.port';
import {DevicesBluetoothStatusRoutes} from '../../modules/devices/public/ports/devices.bluetoothStatusRoutes.port';
import {DevicesBluetoothTelemetry} from '../../modules/devices/public/ports/devices.bluetoothTelemetry.port';
import {DevicesDebugToggles} from '../../modules/devices/public/ports/devices.debugToggles.port';
import {DevicesDeviceLifecycle} from '../../modules/devices/public/ports/devices.deviceLifecycle.port';
import {DevicesDeviceRemovalCaches} from '../../modules/devices/public/ports/devices.deviceRemovalCaches.port';
import {DevicesEnergySensorReads} from '../../modules/devices/public/ports/devices.energySensorReads.port';
import {DevicesEvents} from '../../modules/devices/public/ports/devices.events.port';
import {DevicesDeviceFence} from '../../modules/devices/public/ports/devices.fence.port';
import {DevicesJournalRule} from '../../modules/devices/public/ports/devices.journalRule.port';
import {DevicesReplacement} from '../../modules/devices/public/ports/devices.replacement.port';
import {DevicesRetiredDevices} from '../../modules/devices/public/ports/devices.retiredDevices.port';
import {DevicesRuntimeMessages} from '../../modules/devices/public/ports/devices.runtimeMessages.port';
import {DevicesStatusEnergy} from '../../modules/devices/public/ports/devices.statusEnergy.port';
import {DevicesStatusVirtualProjection} from '../../modules/devices/public/ports/devices.statusVirtualProjection.port';
import {
    setEnergyBillCounterHoldAlerts,
    setEnergyReportPricing
} from '../../modules/energy/energy.module';
import {EnergyBillCounterHoldAlerts} from '../../modules/energy/public/ports/energy.billCounterHoldAlerts.port';
import {EnergyReportPricing} from '../../modules/energy/public/ports/energy.reportPricing.port';
import {setAssetFiles} from '../../modules/identity-access/application/services/ports/assetFiles.slot';
import {setAutomationRules} from '../../modules/identity-access/application/services/ports/automationRules.slot';
import {setDeviceAdmin} from '../../modules/identity-access/application/services/ports/deviceAdmin.slot';
import {AssetFiles} from '../../modules/identity-access/public/ports/identityAccess.assetFiles.port';
import {AutomationRules} from '../../modules/identity-access/public/ports/identityAccess.automationRules.port';
import {DeviceAdmin} from '../../modules/identity-access/public/ports/identityAccess.deviceAdmin.port';
import {
    setOrganizationLifecycleRequests,
    setOrganizationMcpPolicyCache
} from '../../modules/organization/organization.module';
import {OrganizationLifecycleRequests} from '../../modules/organization/public/ports/organization.lifecycleRequests.port';
import {OrganizationMcpPolicyCache} from '../../modules/organization/public/ports/organization.mcpPolicyCache.port';
import {setOrganizationLifecycleBackupFailureAlerts} from '../../modules/organization-lifecycle/organization-lifecycle.module';
import {OrganizationLifecycleBackupFailureAlerts} from '../../modules/organization-lifecycle/public/ports/organizationLifecycle.backupFailureAlerts.port';
import {setPlacesDashboardsGrafanaAlerts} from '../../modules/places-dashboards/places-dashboards.module';
import {PlacesDashboardsGrafanaAlerts} from '../../modules/places-dashboards/public/ports/placesDashboards.grafanaAlerts.port';

/** Hands the Nest-built port adapters to the module slots that read them. */
@Injectable()
export class LegacyPortSlots {
    public constructor(
        grafanaAlerts: PlacesDashboardsGrafanaAlerts,
        billCounterHoldAlerts: EnergyBillCounterHoldAlerts,
        retiredDevices: DevicesRetiredDevices,
        backupFailureAlerts: OrganizationLifecycleBackupFailureAlerts,
        energyCapture: DeviceConnectionEnergyCapture,
        emStatsWrite: DeviceConnectionEmStatsWrite,
        connectionDevices: DeviceConnectionDevices,
        energyLiveQueues: DeviceConnectionEnergyLiveQueues,
        devicesEvents: DevicesEvents,
        journalRule: DevicesJournalRule,
        lifecycleRequests: OrganizationLifecycleRequests,
        nodeRedSender: NodeRedSender,
        energySensorReads: DevicesEnergySensorReads,
        reportPricing: EnergyReportPricing,
        debugToggles: DevicesDebugToggles,
        deviceRemovalCaches: DevicesDeviceRemovalCaches,
        statusEnergy: DevicesStatusEnergy,
        bluetoothTelemetry: DevicesBluetoothTelemetry,
        bluetoothStatusRoutes: DevicesBluetoothStatusRoutes,
        statusVirtualProjection: DevicesStatusVirtualProjection,
        automationRules: AutomationRules,
        mcpPolicyCache: OrganizationMcpPolicyCache,
        accessWatch: DevicesAccessWatch,
        deviceFence: DevicesDeviceFence,
        deviceLifecycle: DevicesDeviceLifecycle,
        replacement: DevicesReplacement,
        runtimeMessages: DevicesRuntimeMessages,
        bluetoothPromotion: DevicesBluetoothPromotion,
        assetFiles: AssetFiles,
        deviceAdmin: DeviceAdmin
    ) {
        setDevicesAccessWatch(accessWatch);
        setDevicesDeviceFence(deviceFence);
        setDevicesDeviceLifecycle(deviceLifecycle);
        setDevicesReplacement(replacement);
        setDevicesRuntimeMessages(runtimeMessages);
        setDevicesBluetoothPromotion(bluetoothPromotion);
        setPlacesDashboardsGrafanaAlerts(grafanaAlerts);
        setEnergyBillCounterHoldAlerts(billCounterHoldAlerts);
        setDevicesRetiredDevices(retiredDevices);
        setOrganizationLifecycleBackupFailureAlerts(backupFailureAlerts);
        setDeviceConnectionEnergyCapture(energyCapture);
        setDeviceConnectionEmStatsWrite(emStatsWrite);
        setDeviceConnectionDevices(connectionDevices);
        setDeviceConnectionEnergyLiveQueues(energyLiveQueues);
        setDevicesEvents(devicesEvents);
        setDevicesJournalRule(journalRule);
        setOrganizationLifecycleRequests(lifecycleRequests);
        setNodeRedSender(nodeRedSender);
        setDevicesEnergySensorReads(energySensorReads);
        setEnergyReportPricing(reportPricing);
        setDevicesDebugToggles(debugToggles);
        setDevicesDeviceRemovalCaches(deviceRemovalCaches);
        setDevicesStatusEnergy(statusEnergy);
        setDevicesBluetoothTelemetry(bluetoothTelemetry);
        setDevicesBluetoothStatusRoutes(bluetoothStatusRoutes);
        setDevicesStatusVirtualProjection(statusVirtualProjection);
        setAutomationRules(automationRules);
        setAssetFiles(assetFiles);
        setDeviceAdmin(deviceAdmin);
        setOrganizationMcpPolicyCache(mcpPolicyCache);
    }
}

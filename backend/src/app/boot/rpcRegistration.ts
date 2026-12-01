// Registers the RPC components with Commander, in the order that decides which
// namespace answers when two share an alias.

import {Injectable} from '@nestjs/common';

import AlertComponent from '../../modules/alerts-notifications/application/services/component/AlertComponent';
import ChannelComponent from '../../modules/alerts-notifications/application/services/component/ChannelComponent';
import MailComponent from '../../modules/alerts-notifications/application/services/component/MailComponent';
import MessageTextComponent from '../../modules/alerts-notifications/application/services/component/MessageTextComponent';
import NotificationComponent from '../../modules/alerts-notifications/application/services/component/NotificationComponent';
import NotificationPolicyComponent from '../../modules/alerts-notifications/application/services/component/NotificationPolicyComponent';
import WebhookComponent from '../../modules/alerts-notifications/application/services/component/WebhookComponent';
import {AutomationComponent} from '../../modules/automation/application/services/component/automationComponent';
// Components — grouped for registration; see registerDefaultComponents() below.
import AddonComponent from '../../modules/device-components/application/services/component/AddonComponent';
import BleComponent from '../../modules/device-components/application/services/component/BleComponent';
import BluAssistComponent from '../../modules/device-components/application/services/component/BluAssistComponent';
import BluGwComponent from '../../modules/device-components/application/services/component/BluGwComponent';
import BTHomeComponent from '../../modules/device-components/application/services/component/BTHomeComponent';
import BTHomeDeviceComponent from '../../modules/device-components/application/services/component/BTHomeDeviceComponent';
import BTHomeSensorComponent from '../../modules/device-components/application/services/component/BTHomeSensorComponent';
import ButtonComponent from '../../modules/device-components/application/services/component/ButtonComponent';
import CameraComponent from '../../modules/device-components/application/services/component/CameraComponent';
import CbComponent from '../../modules/device-components/application/services/component/CbComponent';
import CctComponent from '../../modules/device-components/application/services/component/CctComponent';
import ClientComponent from '../../modules/device-components/application/services/component/ClientComponent';
import CloudComponent from '../../modules/device-components/application/services/component/CloudComponent';
import CoverComponent from '../../modules/device-components/application/services/component/CoverComponent';
import CuryComponent from '../../modules/device-components/application/services/component/CuryComponent';
import DaliComponent from '../../modules/device-components/application/services/component/DaliComponent';
import DevicePowerComponent from '../../modules/device-components/application/services/component/DevicePowerComponent';
import Em1Component from '../../modules/device-components/application/services/component/Em1Component';
import Em1DataComponent from '../../modules/device-components/application/services/component/Em1DataComponent';
import EmComponent from '../../modules/device-components/application/services/component/EmComponent';
import EmDataComponent from '../../modules/device-components/application/services/component/EmDataComponent';
import EthComponent from '../../modules/device-components/application/services/component/EthComponent';
import FanComponent from '../../modules/device-components/application/services/component/FanComponent';
import FloodComponent from '../../modules/device-components/application/services/component/FloodComponent';
import HttpComponent from '../../modules/device-components/application/services/component/HttpComponent';
import HumidityComponent from '../../modules/device-components/application/services/component/HumidityComponent';
import IlluminanceComponent from '../../modules/device-components/application/services/component/IlluminanceComponent';
import InputComponent from '../../modules/device-components/application/services/component/InputComponent';
import IrCodeComponent from '../../modules/device-components/application/services/component/IrCodeComponent';
import IrComponent from '../../modules/device-components/application/services/component/IrComponent';
import IrDeviceComponent from '../../modules/device-components/application/services/component/IrDeviceComponent';
import KnxComponent from '../../modules/device-components/application/services/component/KnxComponent';
import KvsComponent from '../../modules/device-components/application/services/component/KvsComponent';
import LedStripComponent from '../../modules/device-components/application/services/component/LedStripComponent';
import LightComponent from '../../modules/device-components/application/services/component/LightComponent';
import LnmComponent from '../../modules/device-components/application/services/component/LnmComponent';
import MatterComponent from '../../modules/device-components/application/services/component/MatterComponent';
import MbRtuClientComponent from '../../modules/device-components/application/services/component/MbRtuClientComponent';
import MdnsComponent from '../../modules/device-components/application/services/component/MdnsComponent';
import ModbusComponent from '../../modules/device-components/application/services/component/ModbusComponent';
import MqttComponent from '../../modules/device-components/application/services/component/MqttComponent';
import ObjectComponent from '../../modules/device-components/application/services/component/ObjectComponent';
import PillComponent from '../../modules/device-components/application/services/component/PillComponent';
import PillUartComponent from '../../modules/device-components/application/services/component/PillUartComponent';
import Pm1Component from '../../modules/device-components/application/services/component/Pm1Component';
import PresenceComponent from '../../modules/device-components/application/services/component/PresenceComponent';
import PresenceZoneComponent from '../../modules/device-components/application/services/component/PresenceZoneComponent';
import RgbCctComponent from '../../modules/device-components/application/services/component/RgbCctComponent';
import RgbComponent from '../../modules/device-components/application/services/component/RgbComponent';
import RgbwComponent from '../../modules/device-components/application/services/component/RgbwComponent';
import ScriptComponent from '../../modules/device-components/application/services/component/ScriptComponent';
import SerialComponent from '../../modules/device-components/application/services/component/SerialComponent';
import ServiceComponent from '../../modules/device-components/application/services/component/ServiceComponent';
import ShellyComponent from '../../modules/device-components/application/services/component/ShellyComponent';
import SmokeComponent from '../../modules/device-components/application/services/component/SmokeComponent';
import StorageComponent from '../../modules/device-components/application/services/component/StorageComponent';
import SwitchComponent from '../../modules/device-components/application/services/component/SwitchComponent';
import SysComponent from '../../modules/device-components/application/services/component/SysComponent';
import TemperatureComponent from '../../modules/device-components/application/services/component/TemperatureComponent';
import ThermostatComponent from '../../modules/device-components/application/services/component/ThermostatComponent';
import TrvComponent from '../../modules/device-components/application/services/component/TrvComponent';
import UiComponent from '../../modules/device-components/application/services/component/UiComponent';
import VoltmeterComponent from '../../modules/device-components/application/services/component/VoltmeterComponent';
import WebComponent from '../../modules/device-components/application/services/component/WebComponent';
import WifiComponent from '../../modules/device-components/application/services/component/WifiComponent';
import WsComponent from '../../modules/device-components/application/services/component/WsComponent';
import XmodComponent from '../../modules/device-components/application/services/component/XmodComponent';
import ZigbeeComponent from '../../modules/device-components/application/services/component/ZigbeeComponent';
import {DiscoveryComponent} from '../../modules/device-connection/application/services/component/DiscoveryComponent';
import {DeviceIngressComponent} from '../../modules/device-connection/application/services/component/deviceIngressComponent';
import AssignmentComponent from '../../modules/devices/application/services/component/AssignmentComponent';
import DeviceComponent from '../../modules/devices/application/services/component/DeviceComponent';
import DeviceEventComponent from '../../modules/devices/application/services/component/DeviceEventComponent';
import EntityComponent from '../../modules/devices/application/services/component/EntityComponent';
import GroupComponent from '../../modules/devices/application/services/component/GroupComponent';
import KindComponent from '../../modules/devices/application/services/component/KindComponent';
import SensorComponent from '../../modules/devices/application/services/component/SensorComponent';
import ServesComponent from '../../modules/devices/application/services/component/ServesComponent';
import TagComponent from '../../modules/devices/application/services/component/TagComponent';
import {BillActualComponent} from '../../modules/energy/application/services/component/billActualComponent';
import {CarbonComponent} from '../../modules/energy/application/services/component/carbonComponent';
import {EnergyComponent} from '../../modules/energy/application/services/component/energyComponent';
import AdminComponent from '../../modules/identity-access/application/services/component/AdminComponent';
import AuthComponent from '../../modules/identity-access/application/services/component/AuthComponent';
import DomainPolicyComponent from '../../modules/identity-access/application/services/component/DomainPolicyComponent';
import LoginTextComponent from '../../modules/identity-access/application/services/component/LoginTextComponent';
import PermissionComponent from '../../modules/identity-access/application/services/component/PermissionComponent';
import PersonaComponent from '../../modules/identity-access/application/services/component/PersonaComponent';
import PolicyComponent from '../../modules/identity-access/application/services/component/PolicyComponent';
import PrivacyComponent from '../../modules/identity-access/application/services/component/PrivacyComponent';
import RestrictionsComponent from '../../modules/identity-access/application/services/component/RestrictionsComponent';
import SecurityComponent from '../../modules/identity-access/application/services/component/SecurityComponent';
import UserGroupComponent from '../../modules/identity-access/application/services/component/UserGroupComponent';
import IdentityComponent from '../../modules/identity-access/application/services/identity/IdentityComponent';
import {AlexaComponent} from '../../modules/integrations/application/services/component/alexaComponent';
import {BmComponent} from '../../modules/integrations/application/services/component/bmComponent';
import FleetComponent from '../../modules/operations/application/services/component/FleetComponent';
import OperationsComponent from '../../modules/operations/application/services/component/OperationsComponent';
import SystemComponent from '../../modules/operations/application/services/component/SystemComponent';
import AnalyticsComponent from '../../modules/reports/application/services/component/AnalyticsComponent';
import FleetSummaryComponent from '../../modules/reports/application/services/component/FleetSummaryComponent';
import ReportComponent from '../../modules/reports/application/services/component/ReportComponent';
import ReportTemplateComponent from '../../modules/reports/application/services/component/ReportTemplateComponent';
import VirtualComponent from '../../modules/virtual-devices/application/services/component/VirtualComponent';
import VirtualDeviceComponent from '../../modules/virtual-devices/application/services/component/VirtualDeviceComponent';
import VirtualMetaComponent from '../../modules/virtual-devices/application/services/component/VirtualMetaComponent';
import {isComponentEnabled} from '../../platform/config/featureFlags';
import * as Commander from '../../platform/rpc/services/Commander';
import {AI_ASSISTANT_RPC_NAMESPACES} from '../wiring/ai-assistant.wiring';
import {AUDIT_RPC_NAMESPACES} from '../wiring/audit.wiring';
import {AUTOMATION_RPC_NAMESPACES} from '../wiring/automation.wiring';
import {DEV_MODE} from '../wiring/config.wiring';
import {
    DEVICE_CONNECTION_RPC_NAMESPACES,
    WaitingRoomComponent
} from '../wiring/deviceConnection.wiring';
import {ENERGY_RPC_NAMESPACES} from '../wiring/energy.wiring';
import {User} from '../wiring/identityAccess.wiring';
import {INTEGRATIONS_RPC_NAMESPACES} from '../wiring/integrations.wiring';
import {ORGANIZATION_RPC_NAMESPACES} from '../wiring/organization.wiring';
import {BackupComponent} from '../wiring/organizationLifecycle.wiring';
import {PLACES_DASHBOARDS_RPC_NAMESPACES} from '../wiring/placesDashboards.wiring';
import {rpcComponentFrom} from '../wiring/rpcComponents.wiring';
import {
    registerRpcController,
    registerRpcControllers
} from '../wiring/rpcCore.wiring';
import {ModuleLookup} from './appLookup';

@Injectable()
export class RpcRegistration {
    public constructor(private readonly app: ModuleLookup) {}

    // Register default components.
    //
    // Three concern groups, enforced by section below. Adding a new component
    // means deciding which group it belongs to.
    //
    //   Group A — Device Operations   (physical Shelly control)
    //   Group B — Fleet Operations    (organize + analyze across devices)
    //   Group C — System & Admin      (infrastructure, integrations, ops)
    //
    public registerDefaultComponents(
        component: ReturnType<typeof rpcComponentFrom>,
        backupComponent: BackupComponent
    ) {
        const {app} = this;
        // ── Group A — Device Operations ─────────────────────────────────
        // Per-device control, lifecycle, inventory, capability abstraction.
        Commander.registerComponent(component(EntityComponent));
        Commander.registerComponent(component(DeviceComponent));
        Commander.registerComponent(component(ShellyComponent));
        Commander.registerComponent(component(AddonComponent));
        Commander.registerComponent(component(BleComponent));
        Commander.registerComponent(component(BluAssistComponent));
        Commander.registerComponent(component(BmComponent));
        Commander.registerComponent(component(BTHomeComponent));
        Commander.registerComponent(component(BTHomeDeviceComponent));
        Commander.registerComponent(component(BTHomeSensorComponent));
        Commander.registerComponent(component(BluGwComponent));
        Commander.registerComponent(component(ButtonComponent));
        Commander.registerComponent(component(CbComponent));
        Commander.registerComponent(component(CctComponent));
        Commander.registerComponent(component(CloudComponent));
        Commander.registerComponent(component(CoverComponent));
        Commander.registerComponent(component(CuryComponent));
        Commander.registerComponent(component(DaliComponent));
        Commander.registerComponent(component(DevicePowerComponent));
        Commander.registerComponent(component(EthComponent));
        Commander.registerComponent(component(FanComponent));
        Commander.registerComponent(component(FloodComponent));
        Commander.registerComponent(component(HttpComponent));
        Commander.registerComponent(component(HumidityComponent));
        Commander.registerComponent(component(IdentityComponent));
        Commander.registerComponent(component(IlluminanceComponent));
        Commander.registerComponent(component(InputComponent));
        Commander.registerComponent(component(IrComponent));
        Commander.registerComponent(component(IrDeviceComponent));
        Commander.registerComponent(component(IrCodeComponent));
        registerRpcController(app, INTEGRATIONS_RPC_NAMESPACES.irLibrary);
        Commander.registerComponent(component(KnxComponent));
        Commander.registerComponent(component(KvsComponent));
        Commander.registerComponent(component(LedStripComponent));
        Commander.registerComponent(component(LightComponent));
        Commander.registerComponent(component(LnmComponent));
        Commander.registerComponent(component(MatterComponent));
        Commander.registerComponent(component(MbRtuClientComponent));
        registerRpcController(app, PLACES_DASHBOARDS_RPC_NAMESPACES.media);
        Commander.registerComponent(component(EmComponent));
        Commander.registerComponent(component(Em1Component));
        Commander.registerComponent(component(EmDataComponent));
        Commander.registerComponent(component(Em1DataComponent));
        Commander.registerComponent(component(ModbusComponent));
        registerRpcController(app, INTEGRATIONS_RPC_NAMESPACES.mobile);
        Commander.registerComponent(component(MqttComponent));
        Commander.registerComponent(component(ObjectComponent));
        Commander.registerComponent(component(PillComponent));
        Commander.registerComponent(component(PillUartComponent));
        Commander.registerComponent(component(Pm1Component));
        Commander.registerComponent(component(RgbComponent));
        Commander.registerComponent(component(RgbCctComponent));
        Commander.registerComponent(component(RgbwComponent));
        Commander.registerComponent(component(ScriptComponent));
        Commander.registerComponent(component(SecurityComponent));
        Commander.registerComponent(component(SerialComponent));
        Commander.registerComponent(component(ServiceComponent));
        Commander.registerComponent(component(SmokeComponent));
        Commander.registerComponent(component(SwitchComponent));
        Commander.registerComponent(component(SysComponent));
        Commander.registerComponent(component(TemperatureComponent));
        Commander.registerComponent(component(ThermostatComponent));
        Commander.registerComponent(component(TrvComponent));
        Commander.registerComponent(component(UiComponent));
        Commander.registerComponent(component(VirtualComponent));
        Commander.registerComponent(component(VirtualDeviceComponent));
        Commander.registerComponent(component(VirtualMetaComponent));
        Commander.registerComponent(component(VoltmeterComponent));
        Commander.registerComponent(component(WebhookComponent));
        Commander.registerComponent(component(WifiComponent));
        Commander.registerComponent(component(WsComponent));
        Commander.registerComponent(component(XmodComponent));
        Commander.registerComponent(component(ZigbeeComponent));
        // Audit's, energy's, organization's and places-dashboards' namespaces register where their own call below puts them, not here.
        registerRpcControllers(app, [
            AI_ASSISTANT_RPC_NAMESPACES.mcpApproval,
            AUDIT_RPC_NAMESPACES.audit,
            AUDIT_RPC_NAMESPACES.authzAudit,
            AUTOMATION_RPC_NAMESPACES.schedule,
            AUTOMATION_RPC_NAMESPACES.scopedAutomation,
            AUTOMATION_RPC_NAMESPACES.variables,
            DEVICE_CONNECTION_RPC_NAMESPACES.certificate,
            DEVICE_CONNECTION_RPC_NAMESPACES.credential,
            ENERGY_RPC_NAMESPACES.gasConversion,
            ENERGY_RPC_NAMESPACES.tariff,
            INTEGRATIONS_RPC_NAMESPACES.irLibrary,
            INTEGRATIONS_RPC_NAMESPACES.mobile,
            INTEGRATIONS_RPC_NAMESPACES.plugin,
            ORGANIZATION_RPC_NAMESPACES.branding,
            ORGANIZATION_RPC_NAMESPACES.job,
            ORGANIZATION_RPC_NAMESPACES.organization,
            PLACES_DASHBOARDS_RPC_NAMESPACES.asset,
            PLACES_DASHBOARDS_RPC_NAMESPACES.dashboard,
            PLACES_DASHBOARDS_RPC_NAMESPACES.fileTransfer,
            PLACES_DASHBOARDS_RPC_NAMESPACES.fleetMap,
            PLACES_DASHBOARDS_RPC_NAMESPACES.grafana,
            PLACES_DASHBOARDS_RPC_NAMESPACES.location,
            PLACES_DASHBOARDS_RPC_NAMESPACES.media
        ]);
        Commander.registerComponent(backupComponent);
        Commander.registerComponent(component(WaitingRoomComponent));
        Commander.registerComponent(component(DiscoveryComponent));
        registerRpcController(app, PLACES_DASHBOARDS_RPC_NAMESPACES.asset);
        registerRpcController(
            app,
            PLACES_DASHBOARDS_RPC_NAMESPACES.fileTransfer
        );
        Commander.registerComponent(component(AuthComponent));
        if (isComponentEnabled('schedule')) {
            registerRpcController(app, AUTOMATION_RPC_NAMESPACES.schedule);
        }
        if (isComponentEnabled('camera')) {
            Commander.registerComponent(component(CameraComponent));
        }
        if (isComponentEnabled('presence')) {
            Commander.registerComponent(component(PresenceComponent));
            Commander.registerComponent(component(PresenceZoneComponent));
        }

        // ── Group B — Fleet Operations ──────────────────────────────────
        // Cross-device: grouping, analytics, reports, UI composition.
        Commander.registerComponent(component(GroupComponent));
        Commander.registerComponent(component(KindComponent));
        Commander.registerComponent(component(BillActualComponent));
        Commander.registerComponent(component(ReportTemplateComponent));
        registerRpcController(app, PLACES_DASHBOARDS_RPC_NAMESPACES.location);
        Commander.registerComponent(component(ServesComponent));
        Commander.registerComponent(component(TagComponent));
        Commander.registerComponent(component(FleetComponent));
        Commander.registerComponent(component(FleetSummaryComponent));
        registerRpcController(app, PLACES_DASHBOARDS_RPC_NAMESPACES.fleetMap);
        Commander.registerComponent(component(EnergyComponent));
        Commander.registerComponent(component(CarbonComponent));
        Commander.registerComponent(component(SensorComponent));
        registerRpcController(app, ENERGY_RPC_NAMESPACES.tariff);
        registerRpcController(app, ENERGY_RPC_NAMESPACES.gasConversion);
        Commander.registerComponent(component(AnalyticsComponent));
        Commander.registerComponent(component(ReportComponent));
        registerRpcController(app, PLACES_DASHBOARDS_RPC_NAMESPACES.dashboard);
        Commander.registerComponent(component(StorageComponent));
        Commander.registerComponent(component(AlertComponent));
        Commander.registerComponent(component(NotificationComponent));
        Commander.registerComponent(component(ChannelComponent));
        Commander.registerComponent(component(PolicyComponent));
        registerRpcController(app, AUTOMATION_RPC_NAMESPACES.variables);

        // ── Group C — System & Admin ────────────────────────────────────
        // System/infrastructure config, admin ops, external integrations.
        Commander.registerComponent(component(SystemComponent));
        registerRpcController(app, ORGANIZATION_RPC_NAMESPACES.organization);
        Commander.registerComponent(component(PersonaComponent));
        Commander.registerComponent(component(PermissionComponent));
        Commander.registerComponent(component(UserGroupComponent));
        Commander.registerComponent(component(AssignmentComponent));
        registerRpcController(app, AUDIT_RPC_NAMESPACES.authzAudit);
        registerRpcController(app, AI_ASSISTANT_RPC_NAMESPACES.mcpApproval);
        registerRpcController(app, ORGANIZATION_RPC_NAMESPACES.job);
        registerRpcController(
            app,
            DEVICE_CONNECTION_RPC_NAMESPACES.certificate
        );
        registerRpcController(app, DEVICE_CONNECTION_RPC_NAMESPACES.credential);
        Commander.registerComponent(component(DeviceIngressComponent));
        Commander.registerComponent(component(AdminComponent));
        registerRpcController(app, ORGANIZATION_RPC_NAMESPACES.branding);
        Commander.registerComponent(component(PrivacyComponent));
        Commander.registerComponent(component(MessageTextComponent));
        Commander.registerComponent(component(LoginTextComponent));
        Commander.registerComponent(component(NotificationPolicyComponent));
        Commander.registerComponent(component(OperationsComponent));
        Commander.registerComponent(component(RestrictionsComponent));
        Commander.registerComponent(component(DomainPolicyComponent));
        registerRpcController(app, AUDIT_RPC_NAMESPACES.audit);
        Commander.registerComponent(component(AutomationComponent));
        registerRpcController(app, AUTOMATION_RPC_NAMESPACES.scopedAutomation);
        Commander.registerComponent(component(DeviceEventComponent));
        registerRpcController(app, INTEGRATIONS_RPC_NAMESPACES.plugin);
        Commander.registerComponent(component(MailComponent));
        Commander.registerComponent(component(MdnsComponent));
        Commander.registerComponent(component(WebComponent));
        registerRpcController(app, PLACES_DASHBOARDS_RPC_NAMESPACES.grafana);
        Commander.registerComponent(component(AlexaComponent));
        Commander.registerComponent(component(ClientComponent));
        Commander.registerComponent(app.get(User).getUserComponent());
    }

    public registerDevComponents() {
        if (!DEV_MODE) return;
        // Add dev components below
    }
}

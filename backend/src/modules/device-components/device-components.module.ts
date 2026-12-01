import {Module} from '@nestjs/common';

import {RegistryModule} from '../../platform/rpc/rpc-core.module';
import {WebModule} from '../../platform/web/web.module';
import {AuditFacadeModule} from '../audit/public/auditFacade.module';
import {DevicesModule} from '../devices/devices.module';
import {IdentityAccessModule} from '../identity-access/identity-access.module';
import AddonComponent from './application/services/component/AddonComponent';
import BleComponent from './application/services/component/BleComponent';
import BluAssistComponent from './application/services/component/BluAssistComponent';
import BluGwComponent from './application/services/component/BluGwComponent';
import BTHomeComponent from './application/services/component/BTHomeComponent';
import BTHomeDeviceComponent from './application/services/component/BTHomeDeviceComponent';
import BTHomeSensorComponent from './application/services/component/BTHomeSensorComponent';
import ButtonComponent from './application/services/component/ButtonComponent';
import CameraComponent from './application/services/component/CameraComponent';
import CbComponent from './application/services/component/CbComponent';
import CctComponent from './application/services/component/CctComponent';
import ClientComponent from './application/services/component/ClientComponent';
import CloudComponent from './application/services/component/CloudComponent';
import CoverComponent from './application/services/component/CoverComponent';
import CuryComponent from './application/services/component/CuryComponent';
import DaliComponent from './application/services/component/DaliComponent';
import DevicePowerComponent from './application/services/component/DevicePowerComponent';
import Em1Component from './application/services/component/Em1Component';
import Em1DataComponent from './application/services/component/Em1DataComponent';
import EmComponent from './application/services/component/EmComponent';
import EmDataComponent from './application/services/component/EmDataComponent';
import EthComponent from './application/services/component/EthComponent';
import FanComponent from './application/services/component/FanComponent';
import FloodComponent from './application/services/component/FloodComponent';
import HttpComponent from './application/services/component/HttpComponent';
import HumidityComponent from './application/services/component/HumidityComponent';
import IlluminanceComponent from './application/services/component/IlluminanceComponent';
import InputComponent from './application/services/component/InputComponent';
import IrCodeComponent from './application/services/component/IrCodeComponent';
import IrComponent from './application/services/component/IrComponent';
import IrDeviceComponent from './application/services/component/IrDeviceComponent';
import KnxComponent from './application/services/component/KnxComponent';
import KvsComponent from './application/services/component/KvsComponent';
import LedStripComponent from './application/services/component/LedStripComponent';
import LightComponent from './application/services/component/LightComponent';
import LnmComponent from './application/services/component/LnmComponent';
import MatterComponent from './application/services/component/MatterComponent';
import MbRtuClientComponent from './application/services/component/MbRtuClientComponent';
import ModbusComponent from './application/services/component/ModbusComponent';
import MqttComponent from './application/services/component/MqttComponent';
import ObjectComponent from './application/services/component/ObjectComponent';
import PillComponent from './application/services/component/PillComponent';
import PillUartComponent from './application/services/component/PillUartComponent';
import Pm1Component from './application/services/component/Pm1Component';
import PresenceComponent from './application/services/component/PresenceComponent';
import PresenceZoneComponent from './application/services/component/PresenceZoneComponent';
import RgbCctComponent from './application/services/component/RgbCctComponent';
import RgbComponent from './application/services/component/RgbComponent';
import RgbwComponent from './application/services/component/RgbwComponent';
import ScriptComponent from './application/services/component/ScriptComponent';
import SerialComponent from './application/services/component/SerialComponent';
import ServiceComponent from './application/services/component/ServiceComponent';
import ShellyComponent from './application/services/component/ShellyComponent';
import SmokeComponent from './application/services/component/SmokeComponent';
import StorageComponent from './application/services/component/StorageComponent';
import SwitchComponent from './application/services/component/SwitchComponent';
import SysComponent from './application/services/component/SysComponent';
import TemperatureComponent from './application/services/component/TemperatureComponent';
import ThermostatComponent from './application/services/component/ThermostatComponent';
import TrvComponent from './application/services/component/TrvComponent';
import UiComponent from './application/services/component/UiComponent';
import VoltmeterComponent from './application/services/component/VoltmeterComponent';
import WebComponent from './application/services/component/WebComponent';
import WifiComponent from './application/services/component/WifiComponent';
import WsComponent from './application/services/component/WsComponent';
import XmodComponent from './application/services/component/XmodComponent';
import ZigbeeComponent from './application/services/component/ZigbeeComponent';

/** Device components' door: provides the device-component RPC components. */
@Module({
    imports: [
        WebModule,
        DevicesModule,
        IdentityAccessModule,
        AuditFacadeModule,
        RegistryModule
    ],
    providers: [
        AddonComponent,
        BTHomeComponent,
        BTHomeDeviceComponent,
        BTHomeSensorComponent,
        BleComponent,
        BluAssistComponent,
        BluGwComponent,
        ButtonComponent,
        CameraComponent,
        CbComponent,
        CctComponent,
        ClientComponent,
        CloudComponent,
        CoverComponent,
        CuryComponent,
        DaliComponent,
        DevicePowerComponent,
        Em1Component,
        Em1DataComponent,
        EmComponent,
        EmDataComponent,
        EthComponent,
        FanComponent,
        FloodComponent,
        HttpComponent,
        HumidityComponent,
        IlluminanceComponent,
        InputComponent,
        IrCodeComponent,
        IrComponent,
        IrDeviceComponent,
        KnxComponent,
        KvsComponent,
        LedStripComponent,
        LightComponent,
        LnmComponent,
        MatterComponent,
        MbRtuClientComponent,
        ModbusComponent,
        MqttComponent,
        ObjectComponent,
        PillComponent,
        PillUartComponent,
        Pm1Component,
        PresenceComponent,
        PresenceZoneComponent,
        RgbCctComponent,
        RgbComponent,
        RgbwComponent,
        ScriptComponent,
        SerialComponent,
        ServiceComponent,
        ShellyComponent,
        SmokeComponent,
        StorageComponent,
        SwitchComponent,
        SysComponent,
        TemperatureComponent,
        ThermostatComponent,
        TrvComponent,
        UiComponent,
        VoltmeterComponent,
        WebComponent,
        WifiComponent,
        WsComponent,
        XmodComponent,
        ZigbeeComponent
    ]
})
export class DeviceComponentsModule {}

// Plain data of devices' Bluetooth telemetry port: the BLU samples a gateway
// reports and where virtual-devices' router sends them.
import type {BluetoothStatusRoute} from './devices.virtualSource.types';

// One BLU component sample to route from a gateway to its virtual device.
export interface BluetoothTelemetryTarget {
    sourceDeviceListId: number;
    componentKey: string;
    /** Gateway status time; samples of one packet from one gateway share it. */
    ts?: string;
    /** Status fields of this component in the packet. */
    payload?: Readonly<Record<string, unknown>>;
}

// A gateway that reported BLU telemetry, with the organization it belongs to.
export interface BluetoothGatewayIdentity {
    deviceListId: number;
    externalId: string;
    organizationId: string;
}

// One sample's route and the gateway it came through.
export interface RoutedBluetoothTelemetry {
    gatewayExternalId: string;
    route: BluetoothStatusRoute;
}

// Routed samples by telemetry target key.
export interface BluetoothTelemetryRoutingResult {
    accepted: ReadonlyMap<string, RoutedBluetoothTelemetry>;
    /** Copies another gateway delivered first; their gateway still heard the device. */
    suppressed: ReadonlyMap<string, RoutedBluetoothTelemetry>;
}

// What routing takes: the reporting gateways and their samples.
export interface BluetoothTelemetryRoutingInput {
    sources: readonly BluetoothGatewayIdentity[];
    targets: readonly BluetoothTelemetryTarget[];
    /** How long a packet stays claimed; the status-path window when omitted. */
    dedupMs?: number;
}

// One BTHome event sensor value a gateway reported.
export interface BluetoothEventTargetInput {
    sourceDeviceListId: number;
    componentKey: string;
    event: {name?: string; idx?: number; channel: number | null; ts?: number};
    value: unknown;
}

// A gateway to identify; the organization is looked up when omitted.
export interface GatewayIdentityInput {
    deviceListId: number;
    externalId: string;
    organizationId?: string;
}

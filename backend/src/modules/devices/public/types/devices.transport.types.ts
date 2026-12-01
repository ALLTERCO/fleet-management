import type {ShellyMessageUnsafe} from '../../../../platform/rpc/types';
import type {ShellyDeviceEmitter} from '../../../../platform/rpc/utils/TypedEventEmitter';
import type {DeviceSource} from '../../../../types/api/deviceSource';

// The live link a device talks over. Devices declares the shape it needs;
// device-connection's transports fill it.
export interface DeviceTransport {
    // Shown to callers as the device's `source`.
    readonly name: DeviceSource;
    // shellyID once known; lets slow-command timings name the device.
    deviceLabel: string;
    readonly pendingRpcCount: number;
    readonly eventemitter: ShellyDeviceEmitter;
    sendRPC(
        method: string,
        params?: any,
        emitMessage?: boolean,
        signal?: AbortSignal
    ): Promise<any>;
    sendUnsafe(message: ShellyMessageUnsafe): void;
    destroy(): void;
}

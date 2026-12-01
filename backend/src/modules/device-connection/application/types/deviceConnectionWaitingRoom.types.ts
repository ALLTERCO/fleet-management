import type {DeviceIngressWaitingRoomRejectParams} from '@contracts/deviceIngress';
import type {
    CreateIdentityInput,
    DeviceIngressIdentity,
    DeviceIngressWaitingRoomEntry,
    EnsureApprovedFleetDeviceInput,
    EnsureApprovedFleetDeviceResult
} from './deviceIngress/deviceConnectionDeviceIngressRepository.types';

export interface WaitingRoomRepository {
    createIdentity(input: CreateIdentityInput): Promise<DeviceIngressIdentity>;
    getWaitingRoom(input: {
        organizationId: string;
        waitingRoomId: string;
    }): Promise<DeviceIngressWaitingRoomEntry | null>;
    approveWaitingRoom(input: {
        organizationId: string;
        waitingRoomId: string;
        identityId: string;
    }): Promise<DeviceIngressWaitingRoomEntry | null>;
    ensureApprovedFleetDevice(
        input: EnsureApprovedFleetDeviceInput
    ): Promise<EnsureApprovedFleetDeviceResult | null>;
    rejectWaitingRoom(input: {
        organizationId: string;
        waitingRoomId: string;
        reasonCode: DeviceIngressWaitingRoomRejectParams['reasonCode'];
    }): Promise<DeviceIngressWaitingRoomEntry | null>;
}

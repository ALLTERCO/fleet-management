// The slot behind devices' Bluetooth promotion port; app wiring fills it
// before boot.
import type {DevicesBluetoothPromotion} from '../../../public/ports/devices.bluetoothPromotion.port';
import type {
    BluetoothChildPromotionInput,
    BluetoothChildPromotionOutcome,
    BluetoothChildRemovalInput,
    BluetoothChildRemovalOutcome,
    BluetoothGatewayChildPromotion,
    BluetoothPromotionCandidateList
} from '../../../public/types/devices.bluetoothPromotion.types';

// One slot, filled by app wiring before boot.
const slot: {promotion?: DevicesBluetoothPromotion} = {};

const NOT_WIRED = 'Devices Bluetooth promotion port is not wired';

export function setDevicesBluetoothPromotion(
    promotion: DevicesBluetoothPromotion | undefined
): void {
    slot.promotion = promotion;
}

export function listBluetoothPromotionCandidates(
    organizationId: string,
    gatewayExternalId: string
): Promise<BluetoothPromotionCandidateList> {
    return slot.promotion
        ? slot.promotion.listBluetoothPromotionCandidates(
              organizationId,
              gatewayExternalId
          )
        : Promise.reject(new Error(NOT_WIRED));
}

export function promoteBluetoothChild(
    organizationId: string,
    input: BluetoothChildPromotionInput
): Promise<BluetoothChildPromotionOutcome> {
    return slot.promotion
        ? slot.promotion.promoteBluetoothChild(organizationId, input)
        : Promise.reject(new Error(NOT_WIRED));
}

export function promoteBluetoothGatewayChildren(
    organizationId: string,
    gatewayExternalId: string,
    componentKeys: readonly string[]
): Promise<BluetoothGatewayChildPromotion[]> {
    return slot.promotion
        ? slot.promotion.promoteBluetoothGatewayChildren(
              organizationId,
              gatewayExternalId,
              componentKeys
          )
        : Promise.reject(new Error(NOT_WIRED));
}

export function resolveBluetoothChildExternalId(
    organizationId: string,
    gatewayExternalId: string,
    componentKey: string
): Promise<string | null> {
    return slot.promotion
        ? slot.promotion.resolveBluetoothChildExternalId(
              organizationId,
              gatewayExternalId,
              componentKey
          )
        : Promise.reject(new Error(NOT_WIRED));
}

export function removeBluetoothChild(
    organizationId: string,
    input: BluetoothChildRemovalInput
): Promise<BluetoothChildRemovalOutcome> {
    return slot.promotion
        ? slot.promotion.removeBluetoothChild(organizationId, input)
        : Promise.reject(new Error(NOT_WIRED));
}

// Rejects when unwired, by design: only specs that never wired the port see it.
export function runBluetoothReconcile(
    task: () => Promise<boolean>
): Promise<boolean> {
    return slot.promotion
        ? slot.promotion.runBluetoothReconcile(task)
        : Promise.reject(new Error(NOT_WIRED));
}

// The ingress trace members do nothing when unwired: a trace never fails a
// promotion.
export function traceIngressStage(
    shellyID: string,
    stage: string,
    detail?: string
): void {
    slot.promotion?.traceIngressStage(shellyID, stage, detail);
}

export function traceIngressDropped(shellyID: string, reason: string): void {
    slot.promotion?.traceIngressDropped(shellyID, reason);
}

export function traceBluPromoted(bluId: string, detail?: string): void {
    slot.promotion?.traceBluPromoted(bluId, detail);
}

export function traceBluDemoted(bluId: string, detail?: string): void {
    slot.promotion?.traceBluDemoted(bluId, detail);
}

// The slot behind devices' replacement port; app wiring fills it before boot.
import type {DevicesReplacement} from '../../../public/ports/devices.replacement.port';
import type {
    DevicesMeasurementPointFact,
    DevicesMeasurementPointSource
} from '../../../public/types/devices.replacementEnergy.types';
import type {
    ClassifySourceComponentInput,
    CollectBindableComponentKeysInput,
    RoleProjectionBinding,
    SourceComponentClassification,
    VirtualRoleProjection
} from '../../../public/types/devices.replacementVirtual.types';

// One slot, filled by app wiring before boot.
const slot: {replacement?: DevicesReplacement} = {};

const NOT_WIRED = 'Devices replacement port is not wired';

export function setDevicesReplacement(
    replacement: DevicesReplacement | undefined
): void {
    slot.replacement = replacement;
}

export function withDeviceIdentityChange<T>(
    oldShellyID: string,
    newShellyID: string,
    operation: () => Promise<T>
): Promise<T> {
    return slot.replacement
        ? slot.replacement.withDeviceIdentityChange(
              oldShellyID,
              newShellyID,
              operation
          )
        : Promise.reject(new Error(NOT_WIRED));
}

export function invalidateDefaultEnergyRepository(): Promise<void> {
    return slot.replacement
        ? slot.replacement.invalidateDefaultEnergyRepository()
        : Promise.reject(new Error(NOT_WIRED));
}

export function deviceMeasurementPoints(
    dev: DevicesMeasurementPointSource
): DevicesMeasurementPointFact[] {
    if (!slot.replacement) {
        throw new Error(NOT_WIRED);
    }
    return slot.replacement.deviceMeasurementPoints(dev);
}

export function resolveRoleProjection(
    binding: RoleProjectionBinding
): VirtualRoleProjection {
    if (!slot.replacement) {
        throw new Error(NOT_WIRED);
    }
    return slot.replacement.resolveRoleProjection(binding);
}

export function classifySourceComponent(
    input: ClassifySourceComponentInput
): SourceComponentClassification {
    if (!slot.replacement) {
        throw new Error(NOT_WIRED);
    }
    return slot.replacement.classifySourceComponent(input);
}

export function collectBindableComponentKeys(
    input: CollectBindableComponentKeysInput
): string[] {
    if (!slot.replacement) {
        throw new Error(NOT_WIRED);
    }
    return slot.replacement.collectBindableComponentKeys(input);
}

import {Injectable} from '@nestjs/common';

import {DeviceIdentityRuntime} from '../../modules/device-connection/application/services/deviceIdentityRuntime';
import * as energyRepository from '../../modules/energy/adapters/repositories/energyRepository';
import * as measurementPoints from '../../modules/energy/application/services/energy/measurementPoints';
import * as roleProjection from '../../modules/virtual-devices/application/services/virtualDevice/roleProjection';
import * as sourceClassifier from '../../modules/virtual-devices/application/services/virtualDevice/sourceClassifier';

import type {DevicesReplacement} from '../../modules/devices/public/ports/devices.replacement.port';
import type {
    DevicesMeasurementPointFact,
    DevicesMeasurementPointSource
} from '../../modules/devices/public/types/devices.replacementEnergy.types';
import type {
    ClassifySourceComponentInput,
    CollectBindableComponentKeysInput,
    RoleProjectionBinding,
    SourceComponentClassification,
    VirtualRoleProjection
} from '../../modules/devices/public/types/devices.replacementVirtual.types';

/** devices' replacement port over device-connection's identity fence, energy and virtual-devices. */
@Injectable()
export class DevicesRuntimeReplacementAdapter implements DevicesReplacement {
    public constructor(
        private readonly identityRuntime: DeviceIdentityRuntime
    ) {}

    public withDeviceIdentityChange<T>(
        oldShellyID: string,
        newShellyID: string,
        operation: () => Promise<T>
    ): Promise<T> {
        return this.identityRuntime.withDeviceIdentityChange(
            oldShellyID,
            newShellyID,
            operation
        );
    }

    public invalidateDefaultEnergyRepository(): Promise<void> {
        return energyRepository.invalidateDefaultEnergyRepository();
    }

    public deviceMeasurementPoints(
        dev: DevicesMeasurementPointSource
    ): DevicesMeasurementPointFact[] {
        return measurementPoints.deviceMeasurementPoints(dev);
    }

    public resolveRoleProjection(
        binding: RoleProjectionBinding
    ): VirtualRoleProjection {
        return roleProjection.resolveRoleProjection(binding);
    }

    public classifySourceComponent(
        input: ClassifySourceComponentInput
    ): SourceComponentClassification {
        return sourceClassifier.classifySourceComponent(input);
    }

    public collectBindableComponentKeys(
        input: CollectBindableComponentKeysInput
    ): string[] {
        return sourceClassifier.collectBindableComponentKeys(input);
    }
}

// What devices asks the modules above it while it replaces a device's
// hardware: the identity fence, energy's repository cache, the
// measurement points of a snapshot and virtual-devices' role projection and
// source classification. Not a Nest token: app wiring fills
// devices' internal slot with it before boot.
import type {
    DevicesMeasurementPointFact,
    DevicesMeasurementPointSource
} from '../types/devices.replacementEnergy.types';
import type {
    ClassifySourceComponentInput,
    CollectBindableComponentKeysInput,
    RoleProjectionBinding,
    SourceComponentClassification,
    VirtualRoleProjection
} from '../types/devices.replacementVirtual.types';

/** device-connection's, energy's and virtual-devices' calls a hardware replacement makes. */
export abstract class DevicesReplacement {
    /** Runs the operation while both ids are fenced against identity changes. */
    public abstract withDeviceIdentityChange<T>(
        oldShellyID: string,
        newShellyID: string,
        operation: () => Promise<T>
    ): Promise<T>;

    /** Drops energy's cached default repositories so they reload. */
    public abstract invalidateDefaultEnergyRepository(): Promise<void>;

    /** The measurement points a device snapshot exposes. */
    public abstract deviceMeasurementPoints(
        dev: DevicesMeasurementPointSource
    ): DevicesMeasurementPointFact[];

    /** The logical reading definition one role binding resolves to. */
    public abstract resolveRoleProjection(
        binding: RoleProjectionBinding
    ): VirtualRoleProjection;

    /** What one component of a device snapshot is as a binding source. */
    public abstract classifySourceComponent(
        input: ClassifySourceComponentInput
    ): SourceComponentClassification;

    /** The component keys of a device snapshot a role can bind to. */
    public abstract collectBindableComponentKeys(
        input: CollectBindableComponentKeysInput
    ): string[];
}

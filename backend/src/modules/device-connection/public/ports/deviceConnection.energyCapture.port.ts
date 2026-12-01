// What device-connection asks energy on readings and config changes; app supplies adapter
import type {
    DomainSignals,
    EnergyCaptureRowDeps,
    EnergyRowInput
} from '../types/deviceConnection.energyCapture.types';

/** What device-connection's message handler asks energy: capture a row, drop a device's classifier cache. */
export abstract class DeviceConnectionEnergyCapture {
    /** Classifies the row and queues it for storage, with device-connection's resolvers. */
    public abstract captureEnergyRow(
        row: EnergyRowInput,
        deps: EnergyCaptureRowDeps
    ): void;

    /** Drops the device's cached classifications, so the next row re-reads its config. */
    public abstract invalidateClassifierDevice(shellyId: string): void;

    /** True when a row's domain contradicts the component's own signals (a dc_* row reporting an AC frequency). */
    public abstract domainContradictsSignals(
        domain: string,
        signals: DomainSignals
    ): boolean;
}

// The slot behind device-connection's energy-capture port; app wiring fills it before boot.
import type {DeviceConnectionEnergyCapture} from '../../../public/ports/deviceConnection.energyCapture.port';
import type {
    DomainSignals,
    EnergyCaptureRowDeps,
    EnergyRowInput
} from '../../../public/types/deviceConnection.energyCapture.types';

// One slot, filled by app wiring before boot.
const slot: {capture?: DeviceConnectionEnergyCapture} = {};

export function setDeviceConnectionEnergyCapture(
    capture: DeviceConnectionEnergyCapture | undefined
): void {
    slot.capture = capture;
}

/** Hands the row to energy's capture; false (row not captured) while unset. */
export function captureEnergyRow(
    row: EnergyRowInput,
    deps: EnergyCaptureRowDeps
): boolean {
    if (!slot.capture) return false;
    slot.capture.captureEnergyRow(row, deps);
    return true;
}

/** Drops the device's energy classifier cache entries; a no-op while unset. */
export function invalidateEnergyClassifierDevice(shellyId: string): void {
    slot.capture?.invalidateClassifierDevice(shellyId);
}

/** Asks energy whether the row's domain contradicts the component's signals; false (no contradiction counted) while unset. */
export function domainContradictsSignals(
    domain: string,
    signals: DomainSignals
): boolean {
    return slot.capture?.domainContradictsSignals(domain, signals) ?? false;
}

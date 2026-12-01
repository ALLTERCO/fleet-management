import type {ShellyEvent} from '@platform/rpc/types';
import type {FirmwareQueuedUnit} from '../../public/types/firmware.types';

export function activeUnitKey(tenantId: string, deviceId: string): string {
    return `${tenantId}::${deviceId}`;
}

/** Routes an OtaProgress (device id only) to the active unit of the resolved tenant; undefined when none matches. */
export function findActiveUnitForProgress(
    active: ReadonlyMap<string, FirmwareQueuedUnit>,
    tenantId: string | undefined,
    deviceId: string
): FirmwareQueuedUnit | undefined {
    if (!tenantId) return undefined;
    return active.get(activeUnitKey(tenantId, deviceId));
}

export function progressPhase(event: ShellyEvent.OtaProgress['params']): {
    phase: string;
    progressPercent?: number;
} {
    if (event.event === 'ota_success') {
        return {phase: 'rebooting', progressPercent: 100};
    }
    if (event.event === 'ota_progress') {
        return {
            phase: 'downloading',
            progressPercent: event.progress_percent ?? 0
        };
    }
    return {phase: 'downloading', progressPercent: 0};
}

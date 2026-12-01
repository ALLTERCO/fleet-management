import {DomainError} from '@platform/shared/errors/domainError';

import type {DeviceHostTarget} from '../types/discovery/deviceConnectionDeviceHostGuard.types';
import type {ShellyDeviceInfo} from '../types/discovery/deviceConnectionProbeHost.types';

const FW_MIN_MAJOR = 0;

const FW_MIN_MINOR = 11;

export const MAX_DEVICE_INFO_BYTES = 64 * 1024;

function parseVer(ver: string): [number, number] | null {
    const m = ver.match(/^(\d+)\.(\d+)/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2])];
}

function meetsMinFirmware(ver: string): boolean {
    const v = parseVer(ver);
    if (!v) return false;
    if (v[0] > FW_MIN_MAJOR) return true;
    if (v[0] < FW_MIN_MAJOR) return false;
    return v[1] >= FW_MIN_MINOR;
}

export function rejectIfBadShape(
    info: ShellyDeviceInfo,
    target: DeviceHostTarget
): void {
    if (!info?.id || !Number.isInteger(info.gen)) {
        throw new DomainError('NotAShellyDevice', {
            details: {host: target.host, ip: target.ip}
        });
    }
    if (info.gen === 1) {
        throw new DomainError('UnsupportedDeviceGen', {details: {gen: 1}});
    }
    if (info.gen < 2 || info.gen > 4) {
        throw new DomainError('UnsupportedDeviceGen', {
            details: {gen: info.gen}
        });
    }
    if (!meetsMinFirmware(info.ver)) {
        throw new DomainError('FirmwareTooOld', {
            details: {
                required: `${FW_MIN_MAJOR}.${FW_MIN_MINOR}.0`,
                actual: info.ver
            }
        });
    }
}

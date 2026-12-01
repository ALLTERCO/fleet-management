import {createHash} from 'node:crypto';

import {DomainError} from '@platform/shared/errors/domainError';
import {errorCodeOf} from '@platform/shared/utils/errors/errorFields';

import type {FirmwareStartUpdateJobParamsDto} from '@contracts/firmware.dto';
import type {Caller} from '@platform/rpc/Caller';
import type {FirmwareUpdateRequest} from '../types/firmware.types';
import type {FirmwareAutoUpdateJobGroup} from '../types/firmwareAutoUpdate.types';

// Device shutting down, device gone, transport timeout or closed socket: the update has started.
const EXPECTED_UPDATE_START_CODES: ReadonlySet<number> = new Set([
    -109, -32900, -32800
]);

export function isExpectedUpdateStartError(error: unknown): boolean {
    const code = errorCodeOf(error);
    return code !== undefined && EXPECTED_UPDATE_START_CODES.has(code);
}

export function normalizeFirmwareJobRequest(
    params: FirmwareStartUpdateJobParamsDto
): FirmwareUpdateRequest {
    const hasChannel = params.channel === 'stable' || params.channel === 'beta';
    const hasUrl = typeof params.url === 'string' && params.url.length > 0;
    if (hasChannel === hasUrl) {
        throw DomainError.invalidParams(
            'Provide exactly one firmware target: channel or url'
        );
    }
    if (hasChannel) {
        return {
            type: 'channel',
            value: params.channel as 'stable' | 'beta',
            allowDowngrade: params.allowDowngrade === true
        };
    }
    return {
        type: 'url',
        value: params.url as string,
        targetBuildIdHint: params.targetBuildIdHint,
        allowDowngrade: params.allowDowngrade === true
    };
}

export function parseFirmwareUnitRequest(
    raw: Record<string, unknown>
): FirmwareUpdateRequest {
    const allowDowngrade = raw.allowDowngrade === true;
    if (raw.type === 'channel') {
        if (raw.value !== 'stable' && raw.value !== 'beta') {
            throw new Error('Invalid firmware channel request');
        }
        return {type: 'channel', value: raw.value, allowDowngrade};
    }
    if (raw.type === 'url' && typeof raw.value === 'string') {
        return {
            type: 'url',
            value: raw.value,
            targetBuildIdHint:
                typeof raw.targetBuildIdHint === 'string'
                    ? raw.targetBuildIdHint
                    : undefined,
            allowDowngrade
        };
    }
    throw new Error('Invalid firmware job request');
}

export function firmwareJobRequestHash(
    deviceIds: readonly string[],
    request: FirmwareUpdateRequest
): string {
    return createHash('sha256')
        .update(JSON.stringify({deviceIds: [...deviceIds].sort(), request}))
        .digest('hex');
}

export function firmwareJobOwnerKey(
    sender: Caller,
    requestHash: string
): string {
    const user = sender.getUser();
    const actor = user?.userId || user?.username || sender.getGroup();
    return `firmware-job:${actor}:${requestHash}`;
}

export function firmwareAutoUpdateOwnerKey(
    group: FirmwareAutoUpdateJobGroup,
    requestHash: string
): string {
    return `firmware-auto-update:${group.tenantId}:${group.channel}:${requestHash}`;
}

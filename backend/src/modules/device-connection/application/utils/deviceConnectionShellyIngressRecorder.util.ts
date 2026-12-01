import {createHash} from 'node:crypto';

import {truncateSafeDetail} from '@platform/shared/utils/redaction';

import type {DeviceIngressConnectionResult} from '@contracts/deviceIngress';
import type {ShellyIngressRecordInput} from '../types/deviceConnectionShellyIngressRecorder.types';
import type {ShellyIngressRecorderConfig} from '../types/web/ws/handlers/deviceConnectionShellyIngressRecorder.types';

export function shellyConnectionInput(
    input: ShellyIngressRecordInput,
    organizationId: string,
    result: DeviceIngressConnectionResult,
    config: ShellyIngressRecorderConfig
) {
    return {
        organizationId,
        identityId: null,
        credentialId: null,
        reportedExternalId: input.shellyID,
        observedTransport: input.transport,
        result,
        reasonCode: input.reasonCode ?? null,
        remoteAddressHash: null,
        safeDetail: safeDetail(input.detail, config),
        userAgent: null
    };
}

export function safeDetail(
    detail: unknown,
    config: ShellyIngressRecorderConfig
): Record<string, unknown> {
    if (detail === undefined) return {};
    return {detail: truncateSafeDetail(detail, config.safeDetailBytes)};
}

export function hashRemoteAddress(
    remoteAddress: string | undefined
): string | null {
    if (!remoteAddress) return null;
    return createHash('sha256').update(remoteAddress, 'utf8').digest('hex');
}

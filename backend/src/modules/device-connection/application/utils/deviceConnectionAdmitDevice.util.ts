import {DomainError} from '@platform/shared/errors/domainError';

import {serviceUnavailable} from './deviceConnectionUnavailable.util';

import type {
    AdmitDeviceInput,
    AdmitDeviceResult
} from '../types/deviceConnectionAdmitDevice.types';
import type {ShellyDeviceInfo} from '../types/discovery/deviceConnectionProbeHost.types';

export const REBOOT_DELAY_MS = 1_000;

export function authFailed(method: string, reason: string): DomainError {
    return new DomainError('AuthFailed', {
        operation: method,
        details: {reason}
    });
}

// Admit needs auth to write; probe doesn't.
export function rejectIfAuthMissingForMutation(
    info: ShellyDeviceInfo,
    input: AdmitDeviceInput
): void {
    if (info.auth_en === true && !input.password) {
        throw new DomainError('AuthRequired', {
            shellyID: info.id,
            details: {authDomain: info.auth_domain ?? null}
        });
    }
}

// Classifier reads errorData.operation to tell reboot failures from probe-time unreachable
export const ADMIT_REBOOT_OPERATION = 'reboot';

export function retagWithOperation(err: unknown, operation: string): unknown {
    if (!(err instanceof DomainError)) {
        return serviceUnavailable(
            operation,
            err instanceof Error ? err.message : String(err)
        );
    }
    const original = (err.data ?? {}) as {
        details?: Record<string, unknown>;
        operation?: string;
    };
    return new DomainError('ServiceUnavailable', {
        message: err.message,
        operation,
        details: {...(original.details ?? {})}
    });
}

// SQLSTATE for a live intent in another org; surfaced as a clean cross-org refusal
const PENDING_ADMISSION_CROSS_ORG_SQLSTATE = 'FM071';

export function isCrossOrgConflict(err: unknown): boolean {
    return (
        (err as {code?: string})?.code === PENDING_ADMISSION_CROSS_ORG_SQLSTATE
    );
}

export function crossOrgAdmitRefused(
    shellyId: string,
    organizationId: string
): DomainError {
    return new DomainError('CrossOrgReference', {
        message:
            'Device already has a live admission intent for a different organization',
        shellyID: shellyId,
        details: {organizationId}
    });
}

export function admissionResult(
    info: ShellyDeviceInfo,
    ttlSeconds: number
): AdmitDeviceResult {
    return {
        shellyId: info.id,
        gen: info.gen as 2 | 3 | 4,
        rebootingMs: REBOOT_DELAY_MS,
        intentRecorded: true,
        expectedConnectionWithinSec: Math.min(60, ttlSeconds)
    };
}

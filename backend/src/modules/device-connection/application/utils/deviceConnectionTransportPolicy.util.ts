import {DomainError} from '@platform/shared/errors/domainError';

import type {
    DeviceIngressRejectionReason,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {
    TransportPolicyInput,
    TransportViolation
} from '../types/deviceConnectionTransportPolicy.types';
import type {DeviceIngressDeploymentPolicy} from '../types/deviceIngress/deviceConnectionTransportPolicy.types';

export function deploymentTransportRejectionReason(
    observedTransport: DeviceIngressTransport,
    policy: DeviceIngressDeploymentPolicy
): 'legacy_ws_disabled' | null {
    return observedTransport === 'ws' && !policy.allowPlainWs
        ? 'legacy_ws_disabled'
        : null;
}

// Single source of the transport decision; handshake reads the rejection reason from it
function classifyTransportViolation(
    input: TransportPolicyInput
): TransportViolation | null {
    if (
        input.securityModel === 'certificate' &&
        input.observedTransport === 'ws'
    ) {
        return 'certificate_on_plain_ws';
    }
    if (input.observedTransport === 'ws') {
        if (input.riskLevel !== 'legacy') return 'plain_ws_requires_legacy';
        const rejection = deploymentTransportRejectionReason(
            input.observedTransport,
            input.deploymentPolicy
        );
        if (rejection) return rejection;
    }
    if (input.expectedTransport !== input.observedTransport) {
        return 'wrong_transport';
    }
    return null;
}

const VIOLATION_REJECTION_REASON: Record<
    TransportViolation,
    DeviceIngressRejectionReason
> = {
    certificate_on_plain_ws: 'wrong_transport',
    plain_ws_requires_legacy: 'wrong_transport',
    legacy_ws_disabled: 'legacy_ws_disabled',
    wrong_transport: 'wrong_transport'
};

// The precise reason a connection's transport is rejected, or null when allowed.
export function transportRejectionReason(
    input: TransportPolicyInput
): DeviceIngressRejectionReason | null {
    const violation = classifyTransportViolation(input);
    return violation === null ? null : VIOLATION_REJECTION_REASON[violation];
}

export function assertTransportAllowed(input: TransportPolicyInput): void {
    const violation = classifyTransportViolation(input);
    if (violation !== null) throw transportViolationError(violation, input);
}

function transportViolationError(
    violation: TransportViolation,
    input: TransportPolicyInput
): DomainError {
    if (violation === 'certificate_on_plain_ws') {
        return DomainError.invalidParams(
            'certificate ingress cannot use plain ws'
        );
    }
    if (violation === 'plain_ws_requires_legacy') {
        return DomainError.invalidParams(
            'plain ws ingress must be legacy risk'
        );
    }
    if (violation === 'legacy_ws_disabled') {
        return new DomainError('IngressRejected', {
            details: {reasonCode: 'legacy_ws_disabled'}
        });
    }
    return new DomainError('IngressRejected', {
        details: {
            reasonCode: 'wrong_transport',
            expectedTransport: input.expectedTransport,
            observedTransport: input.observedTransport
        }
    });
}

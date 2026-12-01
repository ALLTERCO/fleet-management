import {getConfigTemplate} from './deviceIngress/configTemplates';
import {buildConnectorIdentityInput} from './deviceIngress/connectors';

import type {
    DeviceIngressProfileId,
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport,
    DeviceIngressWaitingRoomApproveParams
} from '@contracts/deviceIngress';
import type {
    CreateIdentityInput,
    DeviceIngressWaitingRoomEntry
} from '../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';

export function identityInputForApproval(input: {
    organizationId: string;
    entry: DeviceIngressWaitingRoomEntry;
    params: DeviceIngressWaitingRoomApproveParams;
}): CreateIdentityInput {
    const security = resolveApprovalSecurity(
        input.entry,
        input.params.profileId
    );
    const subjectId = input.params.deviceId ?? input.entry.reportedExternalId;
    if (input.params.action === 'bind_connector') {
        return {
            ...buildConnectorIdentityInput({
                organizationId: input.organizationId,
                subjectId,
                displayName: input.entry.reportedExternalId,
                transport: security.transport,
                riskLevel: security.riskLevel,
                expectedExternalId: input.entry.reportedExternalId
            }),
            status: 'active'
        };
    }
    return deviceIdentityInput({
        organizationId: input.organizationId,
        subjectId,
        reportedExternalId: input.entry.reportedExternalId,
        security
    });
}

// An accepted device's identity: active and pinned to the id it reported.
export function deviceIdentityInput(input: {
    organizationId: string;
    subjectId: string;
    reportedExternalId: string;
    security: {
        securityModel: DeviceIngressSecurityModel;
        transport: DeviceIngressTransport;
        riskLevel: DeviceIngressRiskLevel;
    };
}): CreateIdentityInput {
    return {
        organizationId: input.organizationId,
        subjectType: 'device',
        subjectId: input.subjectId,
        displayName: input.reportedExternalId,
        securityModel: input.security.securityModel,
        transport: input.security.transport,
        riskLevel: input.security.riskLevel,
        status: 'active',
        expectedExternalId: input.reportedExternalId
    };
}

// Explicit profile wins, then the entry's suggested one, then how the device connected
function resolveApprovalSecurity(
    entry: DeviceIngressWaitingRoomEntry,
    profileId: DeviceIngressProfileId | undefined
): {
    securityModel: DeviceIngressSecurityModel;
    transport: DeviceIngressTransport;
    riskLevel: DeviceIngressRiskLevel;
} {
    const resolved = profileId ?? entry.profileId;
    if (resolved) {
        const profile = getConfigTemplate(resolved);
        return {
            securityModel: profile.securityModel,
            transport: profile.transport,
            riskLevel: profile.riskLevel
        };
    }
    return {
        securityModel: entry.securityModel as DeviceIngressSecurityModel,
        transport: entry.observedTransport as DeviceIngressTransport,
        riskLevel: entry.riskLevel as DeviceIngressRiskLevel
    };
}

import {DomainError} from '@platform/shared/errors/domainError';

import {
    deviceIdentityInput,
    identityInputForApproval
} from '../../utils/deviceConnectionWaitingRoom.util';
import {getConfigTemplate} from '../../utils/deviceIngress/configTemplates';
import {buildConnectorIdentityInput} from '../../utils/deviceIngress/connectors';
import {riskForIngress} from '../../utils/deviceIngress/riskPolicy';

import type {
    DeviceIngressProfileId,
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport,
    DeviceIngressWaitingRoomApproveParams,
    DeviceIngressWaitingRoomRejectParams
} from '@contracts/deviceIngress';
import type {WaitingRoomRepository} from '../../types/deviceConnectionWaitingRoom.types';
import type {
    CreateIdentityInput,
    DeviceIngressIdentity,
    DeviceIngressWaitingRoomEntry,
    EnrollmentUse,
    EnsureApprovedFleetDeviceInput,
    EnsureApprovedFleetDeviceResult
} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {WaitingRoomProbe} from '../../types/deviceIngress/deviceConnectionWaitingRoomProbeRegistry.types';

export async function requireWaitingRoomEntry(input: {
    organizationId: string;
    waitingRoomId: string;
    repository: WaitingRoomRepository;
}): Promise<DeviceIngressWaitingRoomEntry> {
    const entry = await input.repository.getWaitingRoom({
        organizationId: input.organizationId,
        waitingRoomId: input.waitingRoomId
    });
    if (!entry) {
        throw DomainError.notFound(
            'deviceIngress.waitingRoom',
            input.waitingRoomId
        );
    }
    return entry;
}

// Read-only probe over the open socket; no live socket is a clean NoLiveConnection
export async function probeWaitingRoomEntry(input: {
    organizationId: string;
    waitingRoomId: string;
    repository: WaitingRoomRepository;
    getProbe(
        organizationId: string,
        reportedExternalId: string
    ): WaitingRoomProbe | null;
}): Promise<{deviceInfo: unknown; status: unknown}> {
    const entry = await requireWaitingRoomEntry({
        organizationId: input.organizationId,
        waitingRoomId: input.waitingRoomId,
        repository: input.repository
    });
    const probe = input.getProbe(
        input.organizationId,
        entry.reportedExternalId
    );
    if (!probe) {
        throw new DomainError('DeviceOffline', {
            message: `no live connection for ${entry.reportedExternalId}`
        });
    }
    const [deviceInfo, status] = await Promise.all([
        probe.sendRpc('Shelly.GetDeviceInfo'),
        probe.sendRpc('Shelly.GetStatus')
    ]);
    return {deviceInfo, status};
}

export async function approveWaitingRoomEntry(input: {
    organizationId: string;
    entry: DeviceIngressWaitingRoomEntry;
    params: DeviceIngressWaitingRoomApproveParams;
    repository: WaitingRoomRepository;
}): Promise<{
    identity: DeviceIngressIdentity;
    waitingRoom: DeviceIngressWaitingRoomEntry | null;
}> {
    await ensureFleetDeviceForApproval(input);
    const identity = await input.repository.createIdentity(
        identityInputForApproval(input)
    );
    const waitingRoom = await input.repository.approveWaitingRoom({
        organizationId: input.organizationId,
        waitingRoomId: input.params.waitingRoomId,
        identityId: identity.id
    });
    return {identity, waitingRoom};
}

// Accepting a device that joined with an enrollment link gives it the same
// pinned identity as an ingress approval, so the link re-admits only it.
export async function bindEnrollmentLinkIdentities(input: {
    organizationId: string;
    acceptedExternalIds: string[];
    repository: {
        findEnrollmentUses(input: {
            organizationId: string;
            reportedExternalIds: string[];
        }): Promise<EnrollmentUse[]>;
        createIdentity(
            input: CreateIdentityInput
        ): Promise<DeviceIngressIdentity>;
    };
}): Promise<DeviceIngressIdentity[]> {
    const uses = await input.repository.findEnrollmentUses({
        organizationId: input.organizationId,
        reportedExternalIds: input.acceptedExternalIds
    });
    const identities: DeviceIngressIdentity[] = [];
    for (const use of uses) {
        // The device is the truth: pin the transport it joined with.
        const security = {
            securityModel: 'direct_token' as const,
            transport: use.observedTransport,
            riskLevel: riskForIngress({
                securityModel: 'direct_token',
                transport: use.observedTransport
            })
        };
        identities.push(
            await input.repository.createIdentity(
                deviceIdentityInput({
                    organizationId: input.organizationId,
                    subjectId: use.reportedExternalId,
                    reportedExternalId: use.reportedExternalId,
                    security
                })
            )
        );
    }
    return identities;
}

async function ensureFleetDeviceForApproval(input: {
    organizationId: string;
    entry: DeviceIngressWaitingRoomEntry;
    params: DeviceIngressWaitingRoomApproveParams;
    repository: WaitingRoomRepository;
}): Promise<void> {
    if (input.params.action === 'bind_connector') return;
    // An operator's approval is the decision, so it may lift an earlier deny.
    const device = await input.repository.ensureApprovedFleetDevice({
        organizationId: input.organizationId,
        reportedExternalId: input.entry.reportedExternalId,
        overrideDenied: true
    });
    if (device) return;
    throw DomainError.invalidParams(
        'device is already assigned to another organization'
    );
}

export async function rejectWaitingRoomEntry(input: {
    organizationId: string;
    params: DeviceIngressWaitingRoomRejectParams;
    repository: WaitingRoomRepository;
}): Promise<DeviceIngressWaitingRoomEntry> {
    const entry = await input.repository.rejectWaitingRoom({
        organizationId: input.organizationId,
        waitingRoomId: input.params.waitingRoomId,
        reasonCode: input.params.reasonCode
    });
    if (!entry) {
        throw DomainError.notFound(
            'deviceIngress.waitingRoom',
            input.params.waitingRoomId
        );
    }
    return entry;
}

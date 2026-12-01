import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';

import {
    addIndex,
    deleteIndex,
    identityDeviceKey,
    labelKey
} from '../../utils/deviceConnectionConnectionRegistry.util';
import {setLiveConnections} from './metrics';

import type {DeviceIngressMetricLabels} from '../../types/deviceIngress/deviceConnectionMetrics.types';

interface LiveIngressConnection {
    connectionId: string;
    organizationId: string;
    identityId: string;
    // null for a grandfathered admit; closed by identity, not by credential.
    credentialId: string | null;
    reportedExternalId: string;
    metricLabels: DeviceIngressMetricLabels;
    remoteAddressHash?: string | null;
    close(reason: string): void;
}

/** What ConnectionRegistry offers its takers. */
interface ConnectionRegistryContract
    extends Pick<
        ConnectionRegistry,
        | 'registerConnection'
        | 'unregisterConnection'
        | 'closeIdentityConnections'
        | 'closeCredentialConnections'
        | 'closeIdentityDeviceConnections'
        | 'closeConnection'
        | 'listLiveConnections'
        | 'countIdentityConnections'
        | 'countOrganizationConnections'
        | 'countRemoteAddressConnections'
        | 'clearConnectionRegistryForTests'
    > {}

@Injectable()
export class ConnectionRegistry implements ConnectionRegistryContract {
    private readonly byConnection = new Map<string, LiveIngressConnection>();

    private readonly byIdentity = new Map<string, Set<string>>();

    private readonly byCredential = new Map<string, Set<string>>();

    private readonly byIdentityDevice = new Map<string, Set<string>>();

    private readonly byOrganization = new Map<string, Set<string>>();

    private readonly byRemoteAddress = new Map<string, Set<string>>();

    // Live count per label tuple, kept incrementally so the gauge never scans connections
    private readonly countByLabelKey = new Map<string, number>();

    constructor(private readonly recorder: ObservabilityRecorder) {}

    registerConnection(input: LiveIngressConnection): void {
        this.unregisterConnection(input.connectionId);
        this.byConnection.set(input.connectionId, input);
        addIndex(this.byIdentity, input.identityId, input.connectionId);
        if (input.credentialId) {
            addIndex(this.byCredential, input.credentialId, input.connectionId);
        }
        addIndex(this.byOrganization, input.organizationId, input.connectionId);
        if (input.remoteAddressHash) {
            addIndex(
                this.byRemoteAddress,
                input.remoteAddressHash,
                input.connectionId
            );
        }
        addIndex(
            this.byIdentityDevice,
            identityDeviceKey(input.identityId, input.reportedExternalId),
            input.connectionId
        );
        this.bumpLabelCount(input.metricLabels, 1);
    }

    unregisterConnection(connectionId: string): void {
        const existing = this.byConnection.get(connectionId);
        if (!existing) return;
        this.byConnection.delete(connectionId);
        deleteIndex(this.byIdentity, existing.identityId, connectionId);
        if (existing.credentialId) {
            deleteIndex(this.byCredential, existing.credentialId, connectionId);
        }
        deleteIndex(this.byOrganization, existing.organizationId, connectionId);
        if (existing.remoteAddressHash) {
            deleteIndex(
                this.byRemoteAddress,
                existing.remoteAddressHash,
                connectionId
            );
        }
        deleteIndex(
            this.byIdentityDevice,
            identityDeviceKey(existing.identityId, existing.reportedExternalId),
            connectionId
        );
        this.bumpLabelCount(existing.metricLabels, -1);
    }

    closeIdentityConnections(identityId: string, reason: string): number {
        return this.closeIndexedConnections(
            this.byIdentity.get(identityId),
            reason
        );
    }

    closeCredentialConnections(credentialId: string, reason: string): number {
        return this.closeIndexedConnections(
            this.byCredential.get(credentialId),
            reason
        );
    }

    closeIdentityDeviceConnections(
        identityId: string,
        reportedExternalId: string,
        reason: string
    ): number {
        return this.closeIndexedConnections(
            this.byIdentityDevice.get(
                identityDeviceKey(identityId, reportedExternalId)
            ),
            reason
        );
    }

    closeConnection(connectionId: string, reason: string): boolean {
        const connection = this.byConnection.get(connectionId);
        if (!connection) return false;
        connection.close(reason);
        this.unregisterConnection(connectionId);
        return true;
    }

    listLiveConnections(): LiveIngressConnection[] {
        return [...this.byConnection.values()];
    }

    countIdentityConnections(identityId: string): number {
        return this.byIdentity.get(identityId)?.size ?? 0;
    }

    countOrganizationConnections(organizationId: string): number {
        return this.byOrganization.get(organizationId)?.size ?? 0;
    }

    countRemoteAddressConnections(remoteAddressHash: string | null): number {
        if (!remoteAddressHash) return 0;
        return this.byRemoteAddress.get(remoteAddressHash)?.size ?? 0;
    }

    clearConnectionRegistryForTests(): void {
        this.byConnection.clear();
        this.byIdentity.clear();
        this.byCredential.clear();
        this.byIdentityDevice.clear();
        this.byOrganization.clear();
        this.byRemoteAddress.clear();
        this.countByLabelKey.clear();
    }

    private bumpLabelCount(
        labels: DeviceIngressMetricLabels,
        delta: 1 | -1
    ): void {
        const key = labelKey(labels);
        const next = (this.countByLabelKey.get(key) ?? 0) + delta;
        if (next <= 0) this.countByLabelKey.delete(key);
        else this.countByLabelKey.set(key, next);
        setLiveConnections({labels, count: Math.max(0, next)}, this.recorder);
    }

    private closeIndexedConnections(
        connectionIds: Set<string> | undefined,
        reason: string
    ): number {
        if (!connectionIds) return 0;
        let closed = 0;
        for (const connectionId of [...connectionIds]) {
            const connection = this.byConnection.get(connectionId);
            if (!connection) continue;
            connection.close(reason);
            this.unregisterConnection(connectionId);
            closed++;
        }
        return closed;
    }
}

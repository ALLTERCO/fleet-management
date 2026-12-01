import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {truncateSafeDetail} from '@platform/shared/utils/redaction';

import {normalizeIngressOrg} from '../../../../utils/deviceConnectionDefaultOrg.util';
import {
    safeDetail,
    shellyConnectionInput
} from '../../../../utils/deviceConnectionShellyIngressRecorder.util';
import {rejectionSeverityFor} from '../../../../utils/deviceIngress/rejectionReasons';
import {IngressAuditBuffer} from '../../../deviceIngress/ingressAuditBuffer';

import type {
    DeviceIngressConnectionResult,
    DeviceIngressRejectionReason
} from '@contracts/deviceIngress';
import type {ShellyIngressRecordInput} from '../../../../types/deviceConnectionShellyIngressRecorder.types';
import type {AdmissionIntent} from '../../../../types/WaitingRoom/types';
import type {
    ShellyIngressRecorderConfig,
    ShellyIngressRecorderDeps
} from '../../../../types/web/ws/handlers/deviceConnectionShellyIngressRecorder.types';

interface ShellyIngressQueuedInput {
    shellyID: string;
    transport: 'ws' | 'wss';
    detail?: unknown;
}

/** What ShellyIngressRecorder offers its takers. */
interface ShellyIngressRecorderContract
    extends Pick<
        ShellyIngressRecorder,
        | 'recordShellyIngressAccepted'
        | 'recordShellyIngressRejected'
        | 'recordShellyIngressQueued'
    > {}

@Injectable()
export class ShellyIngressRecorder implements ShellyIngressRecorderContract {
    private readonly defaultDeps: ShellyIngressRecorderDeps = {
        enqueueIngressConnection: (input) =>
            this.auditBuffer.enqueueIngressConnection(input),
        recordRejection: (input) =>
            this.auditBuffer.enqueueIngressRejection(input),
        config: ShellyIngressRecorder.readRecorderConfig
    };

    public constructor(private readonly auditBuffer: IngressAuditBuffer) {}

    public async recordShellyIngressAccepted(
        input: ShellyIngressRecordInput,
        deps: ShellyIngressRecorderDeps = this.defaultDeps
    ): Promise<void> {
        const config = deps.config();
        const organizationId = ShellyIngressRecorder.organizationIdFor(
            input.intent,
            config
        );
        if (!organizationId) return;
        await deps.enqueueIngressConnection(
            shellyConnectionInput(input, organizationId, 'accepted', config)
        );
    }

    public async recordShellyIngressRejected(
        input: ShellyIngressRecordInput,
        deps: ShellyIngressRecorderDeps = this.defaultDeps
    ): Promise<void> {
        const config = deps.config();
        const organizationId = ShellyIngressRecorder.organizationIdFor(
            input.intent,
            config
        );
        if (!organizationId || !input.reasonCode) return;
        await deps.enqueueIngressConnection(
            shellyConnectionInput(input, organizationId, 'rejected', config)
        );
        await deps.recordRejection({
            organizationId,
            reasonCode: input.reasonCode,
            severity: rejectionSeverityFor(input.reasonCode),
            reportedExternalId: input.shellyID,
            observedTransport: input.transport,
            safeDetail: safeDetail(input.detail, config)
        });
    }

    // New open devices live in the Redis waiting store; only the connection trail is persisted
    public async recordShellyIngressQueued(
        input: ShellyIngressQueuedInput,
        deps: ShellyIngressRecorderDeps = this.defaultDeps
    ): Promise<void> {
        const config = deps.config();
        const organizationId = normalizeIngressOrg(
            config.defaultOrganizationId
        );
        if (!organizationId) return;
        await deps.enqueueIngressConnection({
            organizationId,
            identityId: null,
            credentialId: null,
            reportedExternalId: input.shellyID,
            observedTransport: input.transport,
            result: 'waiting_room',
            reasonCode: null,
            remoteAddressHash: null,
            safeDetail: safeDetail(input.detail, config),
            userAgent: null
        });
    }

    private static organizationIdFor(
        intent: AdmissionIntent | undefined,
        config: ShellyIngressRecorderConfig
    ): string | null {
        return (
            intent?.organization_id ??
            normalizeIngressOrg(config.defaultOrganizationId)
        );
    }

    private static readRecorderConfig(): ShellyIngressRecorderConfig {
        return {
            defaultOrganizationId: tuning.deviceIngress.defaultOrganizationId,
            safeDetailBytes: tuning.deviceIngress.rejectionDetailMaxBytes
        };
    }
}

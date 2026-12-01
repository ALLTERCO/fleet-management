import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {groupAddDevicesBatch} from '@platform/database/PostgresProvider';
import {analyzeAfterBulkLoad} from '@platform/database/services/databaseDbStatistics.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    createIdentity,
    findEnrollmentUses
} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {bindEnrollmentLinkIdentities} from '../deviceIngress/waitingRoom';
import {WaitingRoom} from '.';

import type {AcceptExternalIdsInput} from '../../types/WaitingRoom/deviceConnectionAcceptExternalIds.types';
import type {
    AcceptChunkHook,
    ClaimApproveResult
} from '../../types/WaitingRoom/deviceConnectionWaitingRoom.types';

/** What AcceptExternalIds offers its takers. */
interface AcceptExternalIdsContract
    extends Pick<AcceptExternalIds, 'acceptExternalIds'> {}

@Injectable()
export class AcceptExternalIds implements AcceptExternalIdsContract {
    private readonly logger = getLogger('waiting-room');

    public constructor(
        private readonly waitingRoom: WaitingRoom,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly devicesHelpers: DevicesReadsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    // fn_admit_batch persists the org; here only in-memory routing state and group cache sync
    async acceptExternalIds(
        input: AcceptExternalIdsInput,
        onChunk?: AcceptChunkHook
    ): Promise<ClaimApproveResult> {
        const {organizationId, externalIds, groupId, username} = input;
        const startMs = performance.now();
        this.logger.debug(
            'waiting-room accept external start org=%s ids=%d group=%s',
            organizationId,
            externalIds.length,
            groupId ?? '<none>'
        );
        const result = await this.waitingRoom.claimAndApproveByExternalIds(
            organizationId,
            externalIds,
            username,
            undefined,
            onChunk
        );
        await this.bindEnrollmentLinks(organizationId, result.success);
        await analyzeAfterBulkLoad(
            result.success.length,
            'waiting room accept'
        );
        this.emitAcceptedSafe(
            result.records.map((r) => r.id),
            organizationId
        );
        if (typeof groupId === 'number' && result.success.length > 0) {
            await this.addToGroup(organizationId, groupId, result.success);
        }
        this.observabilityRecorder.recordRpcTiming(
            'waitingroom.accept_external.total',
            performance.now() - startMs
        );
        this.logger.debug(
            'waiting-room accept external finish org=%s ids=%d success=%d error=%d ms=%d',
            organizationId,
            externalIds.length,
            result.success.length,
            result.error.length,
            Math.round(performance.now() - startMs)
        );
        return result;
    }

    // Admit already committed; without the identity the device's link stops working on restart
    private async bindEnrollmentLinks(
        organizationId: string,
        acceptedExternalIds: string[]
    ): Promise<void> {
        if (acceptedExternalIds.length === 0) return;
        try {
            await bindEnrollmentLinkIdentities({
                organizationId,
                acceptedExternalIds,
                repository: {
                    findEnrollmentUses: (input) => findEnrollmentUses(input),
                    createIdentity: (input) => createIdentity(input)
                }
            });
        } catch (err) {
            this.logger.error(
                'Accepted %d device(s) but could not bind their enrollment links; they need a new link after a restart',
                acceptedExternalIds.length,
                {err}
            );
        }
    }

    // Admit already committed, so a failed group-add leaves the device ungrouped; log error
    private reportGroupAddFailure(
        groupId: number,
        externalIds: string[],
        err: unknown
    ): void {
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.waitingRoomGroupAddFailed
        );
        this.logger.error(
            'Admitted %d device(s) but group-add to group %d FAILED — devices are admitted yet absent from the group',
            externalIds.length,
            groupId,
            {err}
        );
    }

    private emitAcceptedSafe(ids: number[], organizationId: string): void {
        try {
            this.devicesHelpers.emitWaitingRoomAcceptedBatch(
                ids,
                organizationId
            );
        } catch (err) {
            this.logger.warn('emitWaitingRoomAcceptedBatch failed', {err});
        }
    }

    private async addToGroup(
        organizationId: string,
        groupId: number,
        externalIds: string[]
    ): Promise<void> {
        const startMs = performance.now();
        try {
            await groupAddDevicesBatch(organizationId, groupId, externalIds);
            this.devicesEvents.invalidateGroupMembership(
                organizationId,
                externalIds
            );
            this.observabilityRecorder.recordDbTiming(
                'waitingroom.accept_external.group_add',
                performance.now() - startMs
            );
            this.logger.debug(
                'waiting-room accept group-add org=%s group=%d ids=%d ms=%d',
                organizationId,
                groupId,
                externalIds.length,
                Math.round(performance.now() - startMs)
            );
        } catch (err) {
            this.observabilityRecorder.recordDbTiming(
                'waitingroom.accept_external.group_add',
                performance.now() - startMs
            );
            this.reportGroupAddFailure(groupId, externalIds, err);
        }
    }
}

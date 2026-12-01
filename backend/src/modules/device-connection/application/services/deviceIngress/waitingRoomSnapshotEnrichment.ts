import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {mergeDeviceInfo} from '../../utils/deviceConnectionSanitize.util';
import {settledValue} from '../../utils/deviceConnectionWaitingRoomSnapshotEnrichment.util';
import {sanitizeDeviceInfo, sanitizeStatus} from '../WaitingRoom/sanitize';

import type {WaitingRoomProbe} from '../../types/deviceIngress/deviceConnectionWaitingRoomProbeRegistry.types';
import type {SanitizedStatusShape} from '../../types/WaitingRoom/types';

interface WaitingRoomSnapshotEnrichmentInput {
    organizationId: string;
    reportedExternalId: string;
    probe: WaitingRoomProbe;
}

type StatusMerge = (
    organizationId: string,
    shellyID: string,
    status: Record<string, unknown>
) => Promise<boolean>;

/** What WaitingRoomSnapshotEnrichment offers its takers. */
interface WaitingRoomSnapshotEnrichmentContract
    extends Pick<
        WaitingRoomSnapshotEnrichment,
        'enrichOpenWaitingRoomSnapshot'
    > {}

@Injectable()
export class WaitingRoomSnapshotEnrichment
    implements WaitingRoomSnapshotEnrichmentContract
{
    private readonly logger = getLogger('waiting-room-enrichment');

    // Lazy import keeps the Redis barrel out of pure tests that mock the merge.
    private readonly defaultMerge: StatusMerge = async (
        organizationId,
        shellyID,
        status
    ) => {
        const {mergePendingStatus} = await import(
            '../WaitingRoom/redisWaitingStore.js'
        );
        return mergePendingStatus(organizationId, shellyID, status);
    };

    // Open entries live in the Redis store, so the probed snapshot merges there.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    async enrichOpenWaitingRoomSnapshot(
        input: WaitingRoomSnapshotEnrichmentInput,
        merge: StatusMerge = this.defaultMerge
    ): Promise<boolean> {
        const status = await this.readSafeStatus(input.probe);
        if (Object.keys(status).length === 0) return false;
        const merged = await merge(
            input.organizationId,
            input.reportedExternalId,
            status
        );
        if (!merged) {
            // A missed merge loses the device model; the card silently shows the generic logo
            this.logger.warn(
                'waiting-room enrichment for %s did not land: no live entry under org %s',
                input.reportedExternalId,
                input.organizationId
            );
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.waitingRoomEnrichmentMissed
            );
            return false;
        }
        return true;
    }

    private async readSafeStatus(
        probe: WaitingRoomProbe
    ): Promise<SanitizedStatusShape> {
        // allSettled: one probe failing must not discard the other's result.
        const [deviceInfo, liveStatus] = await Promise.allSettled([
            probe.sendRpc('Shelly.GetDeviceInfo'),
            probe.sendRpc('Shelly.GetStatus')
        ]);
        if (deviceInfo.status === 'rejected') {
            this.logProbeFailure('Shelly.GetDeviceInfo', deviceInfo.reason);
        }
        if (liveStatus.status === 'rejected') {
            this.logProbeFailure('Shelly.GetStatus', liveStatus.reason);
        }
        return mergeDeviceInfo(
            sanitizeStatus(settledValue(liveStatus)),
            sanitizeDeviceInfo(settledValue(deviceInfo))
        );
    }

    private logProbeFailure(method: string, reason: unknown): void {
        this.observabilityRecorder.incrementLabeledCounter(
            'waiting_room_probe_failures',
            {
                method
            }
        );
        this.logger.warn('enrichment probe %s failed', method, {err: reason});
    }
}

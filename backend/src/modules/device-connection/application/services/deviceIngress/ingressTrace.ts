// Each stage logs ms since connect and bumps a counter; grep shellyID for the timeline

import {Injectable} from '@nestjs/common';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {recordDeviceIngressElapsed} from '@platform/observability/services/deviceIngressTimings';
import {BoundedMap} from '@platform/shared/services/boundedMap';
import {getLogger} from '@platform/shared/services/logging/logger';

import {traceLine} from '../../utils/deviceConnectionIngressTrace.util';

/** What IngressTrace offers its takers. */
interface IngressTraceContract
    extends Pick<
        IngressTrace,
        | 'ingressConnect'
        | 'ingressStage'
        | 'ingressRegistered'
        | 'ingressDropped'
        | 'ingressBluPromoted'
        | 'ingressBluDemoted'
        | 'ingressClosed'
    > {}

@Injectable()
export class IngressTrace implements IngressTraceContract {
    private readonly logger = getLogger('ingress-trace');

    // Bounded + TTL so a connect storm can't grow it; cleared on register or socket close
    private readonly connectAt = new BoundedMap<string, number>({
        maxSize: 20_000,
        ttlMs: 15 * 60 * 1000
    });

    ingressConnect(shellyID: string): void {
        this.connectAt.set(shellyID, Date.now());
        this.emit(shellyID, 'connect');
    }

    ingressStage(shellyID: string, stage: string, detail?: string): void {
        this.emit(shellyID, stage, detail);
    }

    // Device is in DeviceCollector and listed (commands work); audit is batched off the path
    ingressRegistered(shellyID: string, detail?: string): void {
        this.emit(shellyID, 'registered', detail);
        this.connectAt.delete(shellyID);
    }

    // Closed before live: log the reason, count per reason so drops are countable by cause
    ingressDropped(shellyID: string, reason: string): void {
        this.emit(shellyID, 'dropped', reason);
        incrementLabeledCounter('ingress_dropped_total', {reason});
        this.connectAt.delete(shellyID);
    }

    // BLU children are born from a gateway report: promote starts the clock, demote ends it
    ingressBluPromoted(bluId: string, detail?: string): void {
        this.connectAt.set(bluId, Date.now());
        this.emit(bluId, 'blu-promoted', detail);
    }

    ingressBluDemoted(bluId: string, detail?: string): void {
        this.emit(bluId, 'blu-demoted', detail);
        this.connectAt.delete(bluId);
    }

    ingressClosed(shellyID: string): void {
        this.connectAt.delete(shellyID);
    }

    private emit(shellyID: string, stage: string, detail?: string): void {
        const startedAt = this.connectAt.get(shellyID);
        const ms = startedAt === undefined ? -1 : Date.now() - startedAt;
        this.logger.info(traceLine(shellyID, stage, ms, detail));
        incrementLabeledCounter('ingress_stage_total', {stage});
        recordDeviceIngressElapsed(stage, ms);
    }
}

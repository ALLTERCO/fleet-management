import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {BoundedMap} from '../../shared/services/boundedMap';
import {getLevel} from './samplers';

import type {InitFailureEntry, RpcErrorEntry} from '../types/types';

const METRIC_KEY_LIMIT = tuning.observability.metricKeyLimit;

/** What ObservabilityEventLog offers its takers. */
export interface ObservabilityEventLogContract
    extends Pick<
        ObservabilityEventLog,
        | 'recordRpcError'
        | 'getRpcErrors'
        | 'recordInitFailure'
        | 'getInitFailures'
        | 'recordWsMessage'
        | 'getWsMessageTypes'
        | 'resetEventLog'
    > {}

@Injectable()
export class ObservabilityEventLog implements ObservabilityEventLogContract {
    private readonly rpcErrors: RpcErrorEntry[] = [];

    private readonly initFailures: InitFailureEntry[] = [];

    private readonly wsMessageTypes = new BoundedMap<string, number>({
        maxSize: METRIC_KEY_LIMIT
    });

    recordRpcError(method: string, error: string): void {
        if (getLevel() < 2) return;
        if (this.rpcErrors.length >= tuning.observability.rpcErrorRingSize)
            this.rpcErrors.shift();
        this.rpcErrors.push({method, error, ts: Date.now()});
    }

    getRpcErrors(): readonly RpcErrorEntry[] {
        return this.rpcErrors;
    }

    recordInitFailure(shellyID: string, error: string): void {
        if (getLevel() < 2) return;
        if (
            this.initFailures.length >= tuning.observability.initFailureRingSize
        )
            this.initFailures.shift();
        this.initFailures.push({shellyID, error, ts: Date.now()});
    }

    getInitFailures(): readonly InitFailureEntry[] {
        return this.initFailures;
    }

    recordWsMessage(method: string): void {
        if (getLevel() < 2) return;
        this.wsMessageTypes.set(
            method,
            (this.wsMessageTypes.get(method) ?? 0) + 1
        );
    }

    getWsMessageTypes(): {
        size: number;
        [Symbol.iterator](): IterableIterator<[string, number]>;
    } {
        return this.wsMessageTypes;
    }

    resetEventLog(): void {
        this.rpcErrors.length = 0;
        this.initFailures.length = 0;
        this.wsMessageTypes.clear();
    }
}

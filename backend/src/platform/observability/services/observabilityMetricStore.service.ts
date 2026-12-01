import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {BoundedMap} from '../../shared/services/boundedMap';
import {LabeledSeriesMap} from './observabilityLabeledSeriesMap.service';

import type {
    EdgeCounter,
    ModuleRegistration,
    RpcMethodStats
} from '../types/types';

const METRIC_KEY_LIMIT = tuning.observability.metricKeyLimit;

/** What ObservabilityMetricStore offers its takers. */
export interface ObservabilityMetricStoreContract
    extends Pick<
        ObservabilityMetricStore,
        | 'rpcTimings'
        | 'rpcRequests'
        | 'dbTimings'
        | 'counters'
        | 'applicationEvents'
        | 'labeledCounters'
        | 'gauges'
        | 'labeledGauges'
        | 'modules'
        | 'edgeCounters'
    > {}

/** The metric maps; every one is bounded so dynamic names cannot grow memory. */
@Injectable()
export class ObservabilityMetricStore
    implements ObservabilityMetricStoreContract
{
    readonly rpcTimings = new BoundedMap<string, RpcMethodStats>({
        maxSize: METRIC_KEY_LIMIT
    });
    // Commander-dispatched requests only, cumulative since start or reset.
    readonly rpcRequests = {count: 0, totalMs: 0};
    readonly dbTimings = new BoundedMap<string, RpcMethodStats>({
        maxSize: METRIC_KEY_LIMIT
    });
    readonly counters = new BoundedMap<string, number>({
        maxSize: METRIC_KEY_LIMIT
    });
    readonly applicationEvents = new BoundedMap<string, number>({
        maxSize: METRIC_KEY_LIMIT
    });
    readonly gauges = new BoundedMap<string, number>({
        maxSize: METRIC_KEY_LIMIT
    });
    readonly modules = new Map<string, ModuleRegistration>();
    readonly edgeCounters: EdgeCounter[] = [];

    /** Label values are device-influenced: counters fold excess label-sets into an overflow bucket (monotonic for rate()); gauges cannot be summed, so theirs are LRU-evicted per name. */
    constructor(
        readonly labeledCounters: LabeledSeriesMap,
        readonly labeledGauges: LabeledSeriesMap
    ) {}
}

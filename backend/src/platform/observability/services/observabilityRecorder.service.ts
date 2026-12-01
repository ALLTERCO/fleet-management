// A Nest-injectable forwarder to the plain observability recording functions, so business classes take it by constructor instead of calling the `Observability` barrel.
import {Injectable} from '@nestjs/common';

import {getLevel} from '../level';
import {downsampleHistory} from '../utils/history';
import {querySlowBuilds} from './buildTimings';
import {
    getCounter,
    getGauge,
    incrementApplicationEvent,
    incrementCounter,
    incrementLabeledCounter,
    setGauge,
    setLabeledGauge
} from './counters';
import {recordRpcError, recordWsMessage} from './eventLog';
import {
    getCoarseMetricHistory,
    getMetricHistory,
    isDbWritesDisabled
} from './samplers';
import {
    getRpcMethodP95,
    getSlowRpcs,
    noteRpcCompletion,
    recordDbTiming,
    recordRpcTiming
} from './timings';
import {
    getCachedTopologySnapshot,
    getModuleHistory,
    getTopologyDiff,
    registerHttpStats,
    registerModule
} from './topology';
import {recordBackpressure} from './wsClientHealth';

import type {ModuleRegistration, ModuleStatsGetter} from '../types/types';

/** What ObservabilityRecorder offers its takers. */
export interface ObservabilityRecorderContract
    extends Pick<
        ObservabilityRecorder,
        | 'incrementCounter'
        | 'setGauge'
        | 'getGauge'
        | 'noteRpcCompletion'
        | 'getLevel'
        | 'recordRpcTiming'
        | 'incrementLabeledCounter'
        | 'isDbWritesDisabled'
        | 'recordDbTiming'
        | 'getCounter'
        | 'setLabeledGauge'
        | 'incrementApplicationEvent'
        | 'getCachedTopologySnapshot'
        | 'getTopologyDiff'
        | 'getModuleHistory'
        | 'getSlowRpcs'
        | 'getRpcMethodP95'
        | 'querySlowBuilds'
        | 'getCoarseMetricHistory'
        | 'getMetricHistory'
        | 'downsampleHistory'
        | 'recordRpcError'
        | 'registerHttpStats'
        | 'registerModule'
        | 'recordBackpressure'
        | 'recordWsMessage'
    > {}

/** Stateless: every method calls the same plain function the barrel exports. */
@Injectable()
export class ObservabilityRecorder implements ObservabilityRecorderContract {
    incrementCounter(
        ...args: Parameters<typeof incrementCounter>
    ): ReturnType<typeof incrementCounter> {
        return incrementCounter(...args);
    }

    setGauge(
        ...args: Parameters<typeof setGauge>
    ): ReturnType<typeof setGauge> {
        return setGauge(...args);
    }

    getGauge(
        ...args: Parameters<typeof getGauge>
    ): ReturnType<typeof getGauge> {
        return getGauge(...args);
    }

    noteRpcCompletion(
        ...args: Parameters<typeof noteRpcCompletion>
    ): ReturnType<typeof noteRpcCompletion> {
        return noteRpcCompletion(...args);
    }

    getLevel(
        ...args: Parameters<typeof getLevel>
    ): ReturnType<typeof getLevel> {
        return getLevel(...args);
    }

    recordRpcTiming(
        ...args: Parameters<typeof recordRpcTiming>
    ): ReturnType<typeof recordRpcTiming> {
        return recordRpcTiming(...args);
    }

    incrementLabeledCounter(
        ...args: Parameters<typeof incrementLabeledCounter>
    ): ReturnType<typeof incrementLabeledCounter> {
        return incrementLabeledCounter(...args);
    }

    isDbWritesDisabled(
        ...args: Parameters<typeof isDbWritesDisabled>
    ): ReturnType<typeof isDbWritesDisabled> {
        return isDbWritesDisabled(...args);
    }

    recordDbTiming(
        ...args: Parameters<typeof recordDbTiming>
    ): ReturnType<typeof recordDbTiming> {
        return recordDbTiming(...args);
    }

    getCounter(
        ...args: Parameters<typeof getCounter>
    ): ReturnType<typeof getCounter> {
        return getCounter(...args);
    }

    setLabeledGauge(
        ...args: Parameters<typeof setLabeledGauge>
    ): ReturnType<typeof setLabeledGauge> {
        return setLabeledGauge(...args);
    }

    incrementApplicationEvent(
        ...args: Parameters<typeof incrementApplicationEvent>
    ): ReturnType<typeof incrementApplicationEvent> {
        return incrementApplicationEvent(...args);
    }

    getCachedTopologySnapshot(
        ...args: Parameters<typeof getCachedTopologySnapshot>
    ): ReturnType<typeof getCachedTopologySnapshot> {
        return getCachedTopologySnapshot(...args);
    }

    getTopologyDiff(
        ...args: Parameters<typeof getTopologyDiff>
    ): ReturnType<typeof getTopologyDiff> {
        return getTopologyDiff(...args);
    }

    getModuleHistory(
        ...args: Parameters<typeof getModuleHistory>
    ): ReturnType<typeof getModuleHistory> {
        return getModuleHistory(...args);
    }

    getSlowRpcs(
        ...args: Parameters<typeof getSlowRpcs>
    ): ReturnType<typeof getSlowRpcs> {
        return getSlowRpcs(...args);
    }

    getRpcMethodP95(
        ...args: Parameters<typeof getRpcMethodP95>
    ): ReturnType<typeof getRpcMethodP95> {
        return getRpcMethodP95(...args);
    }

    querySlowBuilds(
        ...args: Parameters<typeof querySlowBuilds>
    ): ReturnType<typeof querySlowBuilds> {
        return querySlowBuilds(...args);
    }

    getCoarseMetricHistory(
        ...args: Parameters<typeof getCoarseMetricHistory>
    ): ReturnType<typeof getCoarseMetricHistory> {
        return getCoarseMetricHistory(...args);
    }

    getMetricHistory(
        ...args: Parameters<typeof getMetricHistory>
    ): ReturnType<typeof getMetricHistory> {
        return getMetricHistory(...args);
    }

    downsampleHistory(
        ...args: Parameters<typeof downsampleHistory>
    ): ReturnType<typeof downsampleHistory> {
        return downsampleHistory(...args);
    }

    recordRpcError(
        ...args: Parameters<typeof recordRpcError>
    ): ReturnType<typeof recordRpcError> {
        return recordRpcError(...args);
    }

    registerHttpStats(
        ...args: Parameters<typeof registerHttpStats>
    ): ReturnType<typeof registerHttpStats> {
        return registerHttpStats(...args);
    }

    recordBackpressure(
        ...args: Parameters<typeof recordBackpressure>
    ): ReturnType<typeof recordBackpressure> {
        return recordBackpressure(...args);
    }

    recordWsMessage(
        ...args: Parameters<typeof recordWsMessage>
    ): ReturnType<typeof recordWsMessage> {
        return recordWsMessage(...args);
    }

    registerModule(name: string, getter: ModuleStatsGetter): void;
    registerModule(name: string, reg: ModuleRegistration): void;
    registerModule(
        name: string,
        arg: ModuleStatsGetter | ModuleRegistration
    ): void {
        if (typeof arg === 'function') {
            registerModule(name, arg);
            return;
        }
        registerModule(name, arg);
    }
}

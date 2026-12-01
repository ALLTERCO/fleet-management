// Short-lived flow copy; failures are cached too, so a down Node-RED costs one warning per window, not per view.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {type FlowRecord} from '../../types/automationNodeDefinitions.types';
import {fetchNodeRedFlows} from './nodeRedFlowClient';

import type {CachedFlows} from '../../types/automationFlowCache.types';

interface CacheEntry {
    value: CachedFlows;
    expiresAt: number;
}

type FlowFetcher = () => Promise<{flows: FlowRecord[]}>;

/** What FlowCache offers its takers. */
interface FlowCacheContract
    extends Pick<FlowCache, 'readCachedFlows' | 'setFlowFetcherForTests'> {}

@Injectable()
export class FlowCache implements FlowCacheContract {
    private readonly logger = getLogger('node-red-flow-cache');

    private entry: CacheEntry | null = null;

    private inflight: Promise<CachedFlows> | null = null;

    private fetcher: FlowFetcher = fetchNodeRedFlows;

    private unreadable(error: unknown): CachedFlows {
        this.logger.warn(
            'Could not read Node-RED flows; device automation links are hidden until it answers',
            {err: error}
        );
        return {ok: false, records: []};
    }

    private readFresh(): Promise<CachedFlows> {
        return this.fetcher().then(
            (payload) => ({ok: true, records: payload.flows}),
            this.unreadable.bind(this)
        );
    }

    private async refresh(): Promise<CachedFlows> {
        const value = await this.readFresh();
        this.entry = {
            value,
            expiresAt: Date.now() + tuning.nodeRed.flowCacheMs
        };
        return value;
    }

    /** Deployed flow records, at most `flowCacheMs` old. Never throws. */
    readCachedFlows(): Promise<CachedFlows> {
        if (this.entry && this.entry.expiresAt > Date.now()) {
            return Promise.resolve(this.entry.value);
        }
        this.inflight ??= this.refresh().finally(() => {
            this.inflight = null;
        });
        return this.inflight;
    }

    /** Test seam: swap the admin-API reader and forget the cached copy. */
    setFlowFetcherForTests(next: FlowFetcher | null): void {
        this.fetcher = next ?? fetchNodeRedFlows;
        this.entry = null;
        this.inflight = null;
    }
}

// Returns [] on any failure so the caller substitutes the static fallback

import {Injectable} from '@nestjs/common';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    buildHistoryUrl,
    outcomeFromStatus,
    parseHistory
} from '../../utils/energyElectricityMapsProvider.util';

import type {RawIntensityResponse} from '../../types/energyElectricityMapsProvider.types';
import type {
    HourlyCarbonPoint,
    HourlyCarbonProvider,
    HourlyCarbonQuery
} from '../../types/report/hourlyCarbonProvider';

interface ElectricityMapsConfig {
    readonly apiKey: string;
    readonly url: string;
    readonly timeoutMs: number;
}

/** What ElectricityMapsProvider offers its takers. */
interface ElectricityMapsProviderContract
    extends Pick<ElectricityMapsProvider, 'buildElectricityMapsProvider'> {}

@Injectable()
export class ElectricityMapsProvider
    implements ElectricityMapsProviderContract
{
    private readonly logger = getLogger('electricityMaps');

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public buildElectricityMapsProvider(
        config: ElectricityMapsConfig
    ): HourlyCarbonProvider {
        return {
            source: 'electricitymaps',
            fetchHourly: (query) => {
                return this.fetchHistoryFor(query, config);
            }
        };
    }

    private async fetchHistoryFor(
        query: HourlyCarbonQuery,
        config: ElectricityMapsConfig
    ): Promise<HourlyCarbonPoint[]> {
        const url = buildHistoryUrl(query, config.url);
        const raw = await this.fetchWithTimeout(url, config);
        if (raw === null) return [];
        return parseHistory(raw, query);
    }

    private async fetchWithTimeout(
        url: string,
        config: ElectricityMapsConfig
    ): Promise<RawIntensityResponse | null> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), config.timeoutMs);
        try {
            const res = await fetch(url, {
                signal: controller.signal,
                headers: {'auth-token': config.apiKey}
            });
            return await ElectricityMapsProvider.handleResponse(res);
        } catch (err) {
            this.recordFailure(err, url);
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    private recordFailure(err: unknown, url: string): void {
        const outcome =
            err instanceof Error && err.name === 'AbortError'
                ? 'timeout'
                : 'error';
        this.observabilityRecorder.incrementLabeledCounter(
            'carbon_electricitymaps_calls_total',
            {
                outcome
            }
        );
        this.logger.warn('electricitymaps call failed url=%s', url, {err});
    }

    private static async handleResponse(
        res: Response
    ): Promise<RawIntensityResponse | null> {
        const outcome = outcomeFromStatus(res.status, res.ok);
        incrementLabeledCounter('carbon_electricitymaps_calls_total', {
            outcome
        });
        if (outcome !== 'success') return null;
        const body = (await res.json()) as RawIntensityResponse;
        return body && typeof body === 'object' ? body : null;
    }
}

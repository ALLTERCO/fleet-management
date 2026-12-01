import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {LiveTariffRepository} from '../../../adapters/repositories/liveTariffRepository';
import {fetchEntsoeDayAhead} from '../../services/tariff/entsoeFetcher';
import {METRIC} from '../../types/energyMetrics.types';
import {todayUtc} from '../../utils/energyLiveTariffPullScheduler.util';

import type {LivePricePoint} from '../../types/energyEntsoeParser.types';

// Tests replace this to avoid live HTTP; production uses the real ENTSO-E fetcher
type EntsoeFetcher = (config: {
    token: string;
    area: string;
    date: string;
    expectedCurrency?: string;
}) => Promise<LivePricePoint[]>;

/** The live tariff pull scheduler's lifecycle, as the app boot drives it. */
interface LiveTariffPullSchedulerLifecycle {
    start(): void;
    stop(): void;
    isRunning(): boolean;
}

/** Live tariff pull on an interval; the app boot starts and stops it. */
@Injectable()
export class LiveTariffPullScheduler
    implements LiveTariffPullSchedulerLifecycle
{
    private readonly logger = getLogger('LiveTariffPullScheduler');
    private activeFetcher: EntsoeFetcher = fetchEntsoeDayAhead;
    private pullInFlight = false;
    private pullBody: () => Promise<void> = () => this.runPullBody();
    private timer: NodeJS.Timeout | null = null;
    private running = false;
    private registered = false;

    public constructor(
        private readonly liveTariffRepository: LiveTariffRepository,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    /** Replace the ENTSO-E fetcher. Pass undefined to restore the default. */
    public setFetcher(fn: EntsoeFetcher | undefined): void {
        this.activeFetcher = fn ?? fetchEntsoeDayAhead;
    }

    /** Replace the pull body. Pass undefined to restore the default. */
    public setPullBody(fn: (() => Promise<void>) | undefined): void {
        this.pullBody = fn ?? (() => this.runPullBody());
    }

    // Skip a tick while the previous pull runs so a slow source cannot stack pulls
    public async runPull(): Promise<void> {
        if (this.pullInFlight) {
            this.observabilityRecorder.incrementCounter(
                METRIC.tariffPullSkippedOverlap
            );
            return;
        }
        this.pullInFlight = true;
        try {
            await this.pullBody();
        } finally {
            this.pullInFlight = false;
        }
    }

    public start(): void {
        this.registerStats();
        if (!tuning.tariffPull.enabled) {
            this.logger.info(
                'tariff pull disabled (FM_TARIFF_PULL_ENABLED=false)'
            );
            return;
        }
        if (this.running) {
            this.logger.warn('live tariff pull scheduler already running');
            return;
        }
        this.running = true;
        this.timer = setInterval(() => {
            void this.runPull();
        }, tuning.tariffPull.intervalMs);
        this.timer.unref?.();
        // Run once immediately so the first pull does not wait a full interval.
        void this.runPull();
        this.logger.info(
            'live tariff pull scheduler started (interval=%dms)',
            tuning.tariffPull.intervalMs
        );
    }

    public stop(): void {
        this.running = false;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.logger.info('live tariff pull scheduler stopped');
    }

    public isRunning(): boolean {
        return this.running;
    }

    private async runPullBody(): Promise<void> {
        const repo = this.liveTariffRepository;
        const sources = await repo.listPullSources();
        if (sources.length === 0) {
            this.logger.debug('no pull-mode live tariff sources configured');
            return;
        }
        // Each source is independent; one failure must not block the rest.
        for (const source of sources) {
            try {
                await this.pullSource(source);
            } catch (err) {
                this.observabilityRecorder.incrementCounter(
                    METRIC.tariffPullErrors
                );
                this.logger.error('tariff %d pull failed', source.tariffId, {
                    err
                });
            }
        }
    }

    private async pullSource(source: {
        tariffId: number;
        provider: string | null;
        providerConfig: any;
    }): Promise<void> {
        if (source.provider !== 'entsoe') {
            this.logger.warn(
                'tariff %d: unknown provider %s \u{2014} skipping',
                source.tariffId,
                source.provider
            );
            return;
        }
        const cfg = source.providerConfig ?? {};
        const token: string = cfg.token ?? '';
        const area: string = cfg.area ?? '';
        if (!token || !area) {
            this.logger.warn(
                'tariff %d: entsoe provider_config missing token or area \u{2014} skipping',
                source.tariffId
            );
            return;
        }
        const date = todayUtc();
        // Zone currency is declared in provider_config (default EUR); a mismatch is rejected
        const expectedCurrency: string = cfg.currency ?? 'EUR';
        const points = await this.activeFetcher({
            token,
            area,
            date,
            expectedCurrency
        });
        const repo = this.liveTariffRepository;
        for (const pt of points) {
            await repo.appendPrice(source.tariffId, pt.tsSeconds, pt.price);
        }
        this.observabilityRecorder.incrementCounter(
            METRIC.tariffPullPointsStored,
            points.length
        );
        this.logger.info(
            'tariff %d: stored %d price point(s) for %s',
            source.tariffId,
            points.length,
            date
        );
    }

    private registerStats(): void {
        if (this.registered) return;
        this.registered = true;
        this.observabilityRecorder.registerModule('liveTariffPullScheduler', {
            stats: () => ({running: this.running ? 1 : 0}),
            topology: {
                role: 'service',
                cluster: 'services',
                zone: 'operations',
                upstreams: ['dbPool'],
                label: 'Live Tariff Pull Scheduler',
                description: 'Periodic ENTSO-E day-ahead price fetch',
                route: '/monitoring/services'
            }
        });
    }
}

// Reads stored totals; the DB reads 15-minute rows only for the unstored part

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {METRIC} from '../../types/energyMetrics.types';
import {sameStatsRows} from '../../utils/energyTotalsRead.util';

import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {EnergyStatsRow} from '../../../public/types/energy.statsRow.types';
import type {
    EnergyTotalsStatsRead,
    ReportStatsOpts
} from '../../types/energyRepository.types';

type TotalsReadMode = 'off' | 'shadow' | 'on';

type StatsRepo = Pick<
    EnergyRepository,
    'queryEnergyStats' | 'queryEnergyTotalsStats'
>;

/** What EnergyTotalsRead offers its takers. */
interface EnergyTotalsReadContract
    extends Pick<EnergyTotalsRead, 'readEnergyStats'> {}

@Injectable()
export class EnergyTotalsRead implements EnergyTotalsReadContract {
    private readonly logger = getLogger('energy-totals');
    // The buckets one stored row holds whole; any other size groups 15-minute rows.
    private readonly storedBuckets: ReadonlySet<string> = new Set([
        '1 hour',
        '1 day',
        '1 month'
    ]);

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    /** The Energy.Query stats read: the 15-minute path when off, the stored totals when on, both compared in shadow. */
    async readEnergyStats(
        repo: StatsRepo,
        opts: ReportStatsOpts,
        mode: TotalsReadMode = tuning.energy.totalsRead
    ): Promise<EnergyStatsRow[]> {
        if (mode === 'off') return repo.queryEnergyStats(opts);
        if (
            !this.storedBuckets.has(opts.bucket) ||
            (opts.timezone && opts.timezone !== 'UTC')
        ) {
            EnergyTotalsRead.countRead('ineligible');
            return repo.queryEnergyStats(opts);
        }
        if (mode === 'on') {
            const read = await repo.queryEnergyTotalsStats(opts, false);
            EnergyTotalsRead.countRead(read.reason);
            return read.rows;
        }
        let read: EnergyTotalsStatsRead;
        try {
            read = await repo.queryEnergyTotalsStats(opts, true);
        } catch (err) {
            // Shadow must never cost the caller an answer the 15-minute path can give.
            this.logger.warn(
                'stored totals read failed, answering from 15-minute rows',
                {err}
            );
            EnergyTotalsRead.countRead('error');
            return repo.queryEnergyStats(opts);
        }
        EnergyTotalsRead.countRead(read.reason);
        if (!sameStatsRows(read.rows, read.old)) {
            this.observabilityRecorder.incrementCounter(
                METRIC.energyTotalsMismatchTotal
            );
            this.logger.warn(
                'stored totals and 15-minute stats differ for %d devices, %s, %s to %s',
                opts.internalIds.length,
                opts.bucket,
                opts.from.toISOString(),
                opts.to.toISOString()
            );
        }
        return read.old;
    }

    private static countRead(reason: string): void {
        incrementLabeledCounter('energy_totals_read_total', {
            path: reason === 'stored' ? 'stored' : '15min',
            reason
        });
    }
}

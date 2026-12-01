// A bulk load leaves the planner without row counts for the tables the
// access rebuild joins, so it picks a nested loop until autoanalyze runs.
// Every bulk path calls this at its end.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {getLogger} from '../../shared/services/logging/logger';
import {callMethod} from '../PostgresProvider';

type CallMethod = (method: string, params: unknown) => Promise<unknown>;

/** What DatabaseStatistics offers its takers. */
export interface DatabaseStatisticsContract
    extends Pick<
        DatabaseStatistics,
        'analyzeAfterBulkLoad' | 'analyzeMissing'
    > {}

/** Refreshes the planner statistics of the access tables after bulk loads. */
@Injectable()
export class DatabaseStatistics implements DatabaseStatisticsContract {
    private readonly logger = getLogger('db-statistics');
    private inFlight: Promise<void> | undefined;

    /** Call once at the end of a bulk path, after the rows are committed. */
    analyzeAfterBulkLoad(
        rows: number,
        source: string,
        call: CallMethod = callMethod
    ): Promise<void> {
        const threshold = tuning.db.analyzeAfterBulkRows;
        if (threshold <= 0 || rows < threshold) return Promise.resolve();
        return this.shared(false, source, call);
    }

    /** Boot: a restored database has rows but no statistics. */
    analyzeMissing(call: CallMethod = callMethod): Promise<void> {
        return this.shared(true, 'start-up check', call);
    }

    private async runAnalyze(
        onlyMissing: boolean,
        source: string,
        call: CallMethod
    ): Promise<void> {
        try {
            await call('organization.fn_analyze_access_tables', {
                p_only_missing: onlyMissing
            });
            this.logger.info('analyzed access tables after %s', source);
        } catch (err) {
            // The data is already committed; autoanalyze is the fallback.
            this.logger.warn('analyze after %s failed', source, {err});
        }
    }

    // Concurrent callers share one run: the second batch's rows are already
    // committed when the running ANALYZE samples the tables, or autoanalyze
    // catches the difference.
    private shared(
        onlyMissing: boolean,
        source: string,
        call: CallMethod
    ): Promise<void> {
        if (this.inFlight) return this.inFlight;
        const run = this.runAnalyze(onlyMissing, source, call).finally(() => {
            if (this.inFlight === run) this.inFlight = undefined;
        });
        this.inFlight = run;
        return run;
    }
}

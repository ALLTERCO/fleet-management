// Periodic sweep of expired report artifacts and instances — started by
// the app boot, stopped on graceful shutdown. Sweeps once at start, then on the
// tuned interval; .unref() so the interval never keeps the event loop alive.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {ReportArtifactCleaner} from '../../services/report/reportArtifactCleanup';

/** Background work with a start and a stop, as the app boot drives it. */
export interface ReportArtifactCleanupBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class ReportArtifactCleanup
    implements ReportArtifactCleanupBackgroundWork
{
    private readonly logger = getLogger('reportArtifactCleanup');
    private timer: NodeJS.Timeout | null = null;

    constructor(private readonly cleaner: ReportArtifactCleaner) {}

    public start(): void {
        if (this.timer) return;
        this.sweep();
        this.timer = setInterval(
            () => this.sweep(),
            tuning.report.cleanupIntervalMs
        );
        this.timer.unref?.();
    }

    public stop(): void {
        if (!this.timer) return;
        clearInterval(this.timer);
        this.timer = null;
    }

    private sweep(): void {
        this.cleaner.cleanupExpiredReportArtifacts().catch((err) => {
            this.logger.warn('report cleanup: sweep failed', {err});
        });
    }
}

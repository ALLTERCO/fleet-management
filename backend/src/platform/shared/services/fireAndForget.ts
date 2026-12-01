// Swallowed-error boundary. fireAndForget = no await; bestEffort = await.
// Both log at debug + bump a labeled counter.

import {Injectable} from '@nestjs/common';

import {runAsBackgroundDbWork} from '../../database/services/databaseDbWorkPriority.service';
import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {getLogger} from './logging/logger';
import {readyFireAndForget} from './ports/fireAndForget.slot';

/** What callers may ask of the swallowed-error boundary; FireAndForget implements it. */
export interface FireAndForgetPort {
    fireAndForget(label: string, work: () => Promise<unknown>): void;
    bestEffort(label: string, work: Promise<unknown>): Promise<void>;
    bestEffortSync(label: string, work: () => void): void;
}

@Injectable()
export class FireAndForget implements FireAndForgetPort {
    private readonly logger = getLogger('fireAndForget');

    // Takes the work as a function so it starts as background database work:
    // nobody waits for it, so it must not hold the foreground reserve.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    fireAndForget(label: string, work: () => Promise<unknown>): void {
        void runAsBackgroundDbWork(work).catch((err) => {
            this.observabilityRecorder.incrementLabeledCounter(
                'background_signal_failed_total',
                {label}
            );
            this.logger.debug(
                'background signal %s failed: %s',
                label,
                err instanceof Error ? err.message : String(err)
            );
        });
    }

    async bestEffort(label: string, work: Promise<unknown>): Promise<void> {
        try {
            await work;
        } catch (err) {
            this.observabilityRecorder.incrementLabeledCounter(
                'best_effort_failed_total',
                {
                    label
                }
            );
            this.logger.debug(
                'best-effort %s failed: %s',
                label,
                err instanceof Error ? err.message : String(err)
            );
        }
    }

    // Sync variant for cleanup / close() calls. Same observability shape.
    bestEffortSync(label: string, work: () => void): void {
        try {
            work();
        } catch (err) {
            this.observabilityRecorder.incrementLabeledCounter(
                'best_effort_failed_total',
                {
                    label
                }
            );
            this.logger.debug(
                'best-effort %s failed: %s',
                label,
                err instanceof Error ? err.message : String(err)
            );
        }
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
export function fireAndForget(
    label: string,
    work: () => Promise<unknown>
): void {
    readyFireAndForget().fireAndForget(label, work);
}

export function bestEffort(
    label: string,
    work: Promise<unknown>
): Promise<void> {
    return readyFireAndForget().bestEffort(label, work);
}

export function bestEffortSync(label: string, work: () => void): void {
    readyFireAndForget().bestEffortSync(label, work);
}

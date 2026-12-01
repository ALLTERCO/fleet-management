// Excess probes wait, past the queue cap they drop (device re-probes on next report)
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {BoundedConcurrency} from '@platform/shared/services/boundedConcurrency';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';

// Concurrency is tunable, queue caps fixed; lazy init because tuning isn't ready at load
const PROBE_QUEUE_MAX = 500;
const GATHER_QUEUE_MAX = 1000;

/** What ProbeConcurrency offers its takers. */
interface ProbeConcurrencyContract
    extends Pick<ProbeConcurrency, 'runBoundedProbe' | 'runBoundedGather'> {}

@Injectable()
export class ProbeConcurrency implements ProbeConcurrencyContract {
    private probeLimiter: BoundedConcurrency | undefined;

    private gatherLimiter: BoundedConcurrency | undefined;

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private getProbeLimiter(): BoundedConcurrency {
        if (!this.probeLimiter) {
            this.probeLimiter = new BoundedConcurrency(
                tuning.waitingRoom.probeConcurrency,
                PROBE_QUEUE_MAX,
                () =>
                    this.observabilityRecorder.incrementCounter(
                        CONN_METRIC.waitingRoomProbeDropped
                    )
            );
        }
        return this.probeLimiter;
    }

    // Heavier than a card fill: own budget so a slow gather can't starve card fills
    private getGatherLimiter(): BoundedConcurrency {
        if (!this.gatherLimiter) {
            this.gatherLimiter = new BoundedConcurrency(
                tuning.waitingRoom.gatherConcurrency,
                GATHER_QUEUE_MAX,
                () =>
                    this.observabilityRecorder.incrementCounter(
                        CONN_METRIC.waitingRoomGatherDropped
                    )
            );
        }
        return this.gatherLimiter;
    }

    runBoundedProbe(fn: () => Promise<void>): Promise<boolean> {
        return this.getProbeLimiter().run(fn);
    }

    runBoundedGather(fn: () => Promise<void>): Promise<boolean> {
        return this.getGatherLimiter().run(fn);
    }
}

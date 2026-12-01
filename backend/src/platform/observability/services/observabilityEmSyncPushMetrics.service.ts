import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {histogram} from './metrics';
import {getLevel} from './samplers';

// Preserve reported model names up to the cap, then share one overflow series.
const MODEL_LABEL_MAX = 32;
const UNKNOWN_MODEL = 'unknown';

const pushDelay = histogram({
    name: 'fm_em_sync_push_delay_seconds',
    help: 'Time from the end of a pushed EM meter record to its receipt, by meter model',
    labelNames: ['model'],
    buckets: [0.5, 1, 2, 3, 5, 10, 20, 30, 60, 120, 300]
});

export function emModelLabel(app: string | undefined): string {
    const safe = (app ?? '')
        .replace(/[^A-Za-z0-9._-]/g, '')
        .slice(0, MODEL_LABEL_MAX);
    return safe || UNKNOWN_MODEL;
}

/** What ObservabilityEmSyncPushMetrics offers its takers. */
export interface ObservabilityEmSyncPushMetricsContract
    extends Pick<ObservabilityEmSyncPushMetrics, 'recordEmSyncPushDelay'> {}

@Injectable()
export class ObservabilityEmSyncPushMetrics
    implements ObservabilityEmSyncPushMetricsContract
{
    private readonly modelLabels = new Set<string>();

    recordEmSyncPushDelay(delaySeconds: number, app: string | undefined): void {
        if (
            getLevel() < 1 ||
            !Number.isFinite(delaySeconds) ||
            delaySeconds < 0
        )
            return;
        let model = emModelLabel(app);
        if (model !== UNKNOWN_MODEL && !this.modelLabels.has(model)) {
            if (
                this.modelLabels.size >=
                tuning.observability.labeledSeriesPerNameMax
            )
                model = 'other';
            else this.modelLabels.add(model);
        }
        pushDelay.observe({model}, delaySeconds);
    }
}

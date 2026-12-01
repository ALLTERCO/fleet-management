// Per-device event-rate tracker. EWMA-smoothed; flag with hysteresis.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';

interface DeviceState {
    rateHz: number;
    lastTickMs: number;
    anomalous: boolean;
}

/** What AnomalyMetric offers its takers. */
export interface AnomalyMetricContract
    extends Pick<
        AnomalyMetric,
        | 'recordEvent'
        | 'getRate'
        | 'isAnomalous'
        | 'trackedSize'
        | 'currentAnomalousCount'
        | 'resetForTests'
    > {}

@Injectable()
export class AnomalyMetric implements AnomalyMetricContract {
    private readonly tracked = new BoundedMap<string, DeviceState>({
        maxSize: tuning.device.rateTrackedMax
    });

    private anomalousCount = 0;

    constructor(private readonly observabilityRecorder: ObservabilityRecorder) {
        this.observabilityRecorder.registerModule('deviceAnomaly', {
            stats: () => ({
                tracked: this.tracked.size,
                currentAnomalous: this.anomalousCount,
                thresholdHz: tuning.device.rateAnomalyHz,
                recoveryHz: tuning.device.rateRecoveryHz,
                instantCapHz: tuning.device.rateInstantCapHz
            }),
            topology: {
                role: 'transform',
                cluster: 'pipeline',
                upstreams: ['statusQueue'],
                label: 'Anomaly Detection',
                description: 'Per-device rate anomaly tracker',
                route: '/monitoring/events'
            }
        });
    }

    recordEvent(shellyID: string, nowMs = Date.now()): void {
        const alpha = tuning.device.rateEwmaAlpha;
        const prev = this.tracked.get(shellyID);
        let rate: number;
        if (!prev) {
            rate = 1;
        } else {
            const dt = Math.max(1, nowMs - prev.lastTickMs);
            const instant = Math.min(1000 / dt, tuning.device.rateInstantCapHz);
            rate = alpha * instant + (1 - alpha) * prev.rateHz;
        }
        const wasAnomalous = prev?.anomalous ?? false;
        const nowAnomalous = wasAnomalous
            ? rate > tuning.device.rateRecoveryHz
            : rate > tuning.device.rateAnomalyHz;
        if (nowAnomalous && !wasAnomalous) {
            this.observabilityRecorder.incrementCounter(
                'device_anomaly_transitions_total'
            );
            this.anomalousCount++;
        } else if (!nowAnomalous && wasAnomalous) {
            this.anomalousCount = Math.max(0, this.anomalousCount - 1);
        }
        this.tracked.set(shellyID, {
            rateHz: rate,
            lastTickMs: nowMs,
            anomalous: nowAnomalous
        });
    }

    getRate(shellyID: string): number {
        return this.tracked.get(shellyID)?.rateHz ?? 0;
    }

    isAnomalous(shellyID: string): boolean {
        return this.tracked.get(shellyID)?.anomalous ?? false;
    }

    trackedSize(): number {
        return this.tracked.size;
    }

    currentAnomalousCount(): number {
        return this.anomalousCount;
    }

    resetForTests(): void {
        for (const k of [...this.tracked.keys()]) this.tracked.delete(k);
        this.anomalousCount = 0;
    }
}

import {Injectable} from '@nestjs/common';
// Slow-start admission gate per WS cohort. IOTC pattern: cap accepts
// per second; over-cap upgrades close the socket immediately so the
// device falls back to its own reconnect backoff.

import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {
    type AdmissionState,
    canAccept,
    newAdmissionState,
    recordAccept
} from '../../utils/ws/webAdmissionCounter.util';

export interface AdmissionGateOptions {
    label: string;
    capPerSec: number;
    now?: () => number;
}

/** What AdmissionGate offers its takers. */
export interface AdmissionGateContract
    extends Pick<AdmissionGate, 'tryAdmit'> {}

@Injectable()
export class AdmissionGate implements AdmissionGateContract {
    private readonly label: string;
    private readonly capPerSec: number;
    private readonly now: () => number;
    private state: AdmissionState;

    constructor(
        opts: AdmissionGateOptions,
        private readonly recorder: ObservabilityRecorder
    ) {
        this.label = opts.label;
        this.capPerSec = opts.capPerSec;
        this.now = opts.now ?? (() => Date.now());
        this.state = newAdmissionState(this.now());
    }

    // Disabled gate always admits; otherwise check + record.
    tryAdmit(): boolean {
        if (this.capPerSec <= 0) return true;
        const now = this.now();
        if (!canAccept(this.state, this.capPerSec, now)) {
            this.recorder.incrementLabeledCounter(
                'ws_admission_rejected_total',
                {cohort: this.label}
            );
            return false;
        }
        this.state = recordAccept(this.state, now);
        return true;
    }
}

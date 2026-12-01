// Boot registers the saved devices once, so a row that could not be built
// then stayed invisible until the next restart. A timer re-reads the store and
// registers what is missing, which also picks up rows written out-of-band.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config/tuning';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {
    runContained,
    safeInterval
} from '../../../../platform/shared/services/faultGuard';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import * as DeviceCollector from '../services/DeviceCollector';
import {loadSavedDevices} from '../services/device/deviceLoad';
import {dropDeletedDevices} from '../services/device/deviceLoadReconcile';

const SOURCE = 'deviceLoadReconcile';

/** The load reconcile's lifecycle, as the app boot and tests drive it. */
export interface DeviceLoadReconcileBackgroundWork {
    start(): void;
    stop(): void;
}

@Injectable()
export class DeviceLoadReconcileWorker
    implements DeviceLoadReconcileBackgroundWork
{
    private readonly logger = getLogger('device-load-reconcile');
    private timer: NodeJS.Timeout | null = null;

    /** Start the reconcile. A zero interval disables it. */
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(): void {
        const intervalMs = tuning.device.loadReconcileMs;
        if (intervalMs <= 0 || this.timer) return;
        this.timer = safeInterval(SOURCE, intervalMs, () => this.runOnce());
        this.timer.unref();
        this.logger.info('device load reconcile every %s ms', intervalMs);
        // Run at once: a boot gap should not wait a whole interval to be closed.
        runContained(SOURCE, () => this.runOnce());
    }

    public stop(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    private async runOnce(): Promise<void> {
        await dropDeletedDevices();
        const before = new Set(DeviceCollector.getAllShellyIDs());
        // skipRegistered is load-bearing: register() destroys and replaces a live
        // device, so a plain re-load would tear down every connected device.
        const registered = await loadSavedDevices({skipRegistered: true});
        if (registered === 0) return;
        const recovered = DeviceCollector.getAll()
            .map((device) => device.shellyID)
            .filter((shellyID) => !before.has(shellyID));
        this.observabilityRecorder.incrementCounter(
            'device_load_reconcile_recovered',
            registered
        );
        this.logger.error(
            'device load reconcile registered %s saved device(s) missing from memory: %s',
            registered,
            recovered.join(', ')
        );
    }
}

import {DevicesFacade} from '@modules/devices/public/facade/devices.facade';
import {OrganizationFirmwareJobsFacade} from '@modules/organization/public/facade/organization.firmwareJobs.facade';
import {Inject, Injectable} from '@nestjs/common';
import {formatError} from '@platform/shared/utils/formatError';

import {type FirmwareQueuedUnit} from '../../public/types/firmware.types';
import {FIRMWARE_JOB_LOGGER} from '../types/firmware.tokens';
import {
    activeUnitKey,
    findActiveUnitForProgress,
    progressPhase
} from '../utils/firmwareJobUnits.utils';

import type {ShellyEvent} from '@platform/rpc/types';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';

// Devices report progress about once a second, so only each unit's latest progress is written, once per window.
const PROGRESS_FLUSH_MS = 1000;

/** Device OTA progress for the units in flight: written in batches, errors fail the unit. */
@Injectable()
export class FirmwareOtaProgressService {
    private unsubscribe: (() => void) | null = null;
    // Keyed per device: OtaProgress carries only the device id.
    private readonly activeUnitsByKey = new Map<string, FirmwareQueuedUnit>();
    private readonly pendingProgress = new Map<
        number,
        {unit: FirmwareQueuedUnit; progress: ReturnType<typeof progressPhase>}
    >();
    private progressTimer: NodeJS.Timeout | null = null;
    private readonly failedUnits = new Set<number>();

    public constructor(
        private readonly devices: DevicesFacade,
        private readonly jobs: OrganizationFirmwareJobsFacade,
        @Inject(FIRMWARE_JOB_LOGGER) private readonly logger: Logger
    ) {}

    public subscribe(): void {
        if (this.unsubscribe !== null) return;
        this.unsubscribe = this.devices.onOtaProgress((event) =>
            this.handleOtaProgress(event)
        );
    }

    public stop(): void {
        if (this.unsubscribe !== null) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
        this.activeUnitsByKey.clear();
        this.failedUnits.clear();
        if (this.progressTimer) clearTimeout(this.progressTimer);
        this.progressTimer = null;
        this.pendingProgress.clear();
    }

    public track(unit: FirmwareQueuedUnit): void {
        this.activeUnitsByKey.set(
            activeUnitKey(unit.tenant_id, unit.device_id),
            unit
        );
        this.failedUnits.delete(unit.id);
    }

    public untrack(unit: FirmwareQueuedUnit): void {
        const key = activeUnitKey(unit.tenant_id, unit.device_id);
        if (this.activeUnitsByKey.get(key)?.id === unit.id) {
            this.activeUnitsByKey.delete(key);
        }
        this.failedUnits.delete(unit.id);
    }

    public hasFailed(unit: FirmwareQueuedUnit): boolean {
        return this.failedUnits.has(unit.id);
    }

    public async markUnitFailed(
        unit: FirmwareQueuedUnit,
        error: string
    ): Promise<boolean> {
        this.failedUnits.add(unit.id);
        const settled = await this.jobs.markFirmwareUnitFailed({
            id: unit.id,
            executionId: unit.execution_id,
            lastError: error
        });
        if (!settled) return false;
        this.jobs.emitJobUnitUpdated(
            {
                jobId: unit.job_id,
                kind: 'firmware',
                unitId: String(unit.id),
                status: 'failed',
                deviceId: unit.device_id,
                error
            },
            unit.tenant_id
        );
        return true;
    }

    private async applyOtaProgressEvent(
        unit: FirmwareQueuedUnit,
        params: ShellyEvent.OtaProgress['params']
    ): Promise<void> {
        if (params.event === 'ota_error') {
            await this.markUnitFailed(unit, params.msg || 'OTA update failed');
            return;
        }

        this.pendingProgress.set(unit.id, {
            unit,
            progress: progressPhase(params)
        });
        this.progressTimer ??= setTimeout(() => {
            void this.flushProgress().catch((error) =>
                this.logger.warn(
                    'firmware progress flush failed: %s',
                    formatError(error)
                )
            );
        }, PROGRESS_FLUSH_MS);
    }

    // Progress is a live hint; a failed write is dropped, the next event refreshes it.
    private async flushProgress(): Promise<void> {
        this.progressTimer = null;
        const batch = [...this.pendingProgress.values()];
        this.pendingProgress.clear();
        if (batch.length === 0) return;
        const settled = await this.jobs.markFirmwareUnitsProgress(
            batch.map(({unit, progress}) => ({
                id: unit.id,
                executionId: unit.execution_id,
                phase: progress.phase,
                progressPercent: progress.progressPercent
            }))
        );
        for (const {unit, progress} of batch) {
            if (!settled.has(unit.id)) continue;
            this.jobs.emitJobUnitUpdated(
                {
                    jobId: unit.job_id,
                    kind: 'firmware',
                    unitId: String(unit.id),
                    status: 'running',
                    deviceId: unit.device_id,
                    phase: progress.phase,
                    progressPercent: progress.progressPercent
                },
                unit.tenant_id
            );
        }
    }

    private handleOtaProgress(event: ShellyEvent.OtaProgress): void {
        const deviceId = event.params.shellyID;
        const tenantId = this.devices.getDeviceOrg(deviceId);
        // Without a resolvable tenant the unit is unknown; dropping the update beats attributing it to the wrong unit.
        const unit = findActiveUnitForProgress(
            this.activeUnitsByKey,
            tenantId,
            deviceId
        );
        if (!unit) return;
        void this.applyOtaProgressSafely(unit, event.params);
    }

    private async applyOtaProgressSafely(
        unit: FirmwareQueuedUnit,
        params: ShellyEvent.OtaProgress['params']
    ): Promise<void> {
        try {
            await this.applyOtaProgressEvent(unit, params);
        } catch (error) {
            this.logger.warn(
                'firmware progress update for unit %d failed: %s',
                unit.id,
                formatError(error)
            );
        }
    }
}

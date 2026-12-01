// Seeds the override cache at startup so the hot path is a pure cache read; rerun-safe

import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

import {listClassifications} from '../../adapters/repositories/energyClassificationRepository';
import {EnergyOverrideCacheService} from './energyOverrideCache';

import type {EnergyClassificationRow} from '@contracts/energy';

/** What the energy override loader offers: the boot-time seed of the override cache and a per-device refresh. */
interface EnergyOverrideLoaderContract {
    seedAllOverrides(): Promise<void>;
    refreshDeviceOverrides(deviceId: number): Promise<void>;
}

@Injectable()
export class EnergyOverrideLoader implements EnergyOverrideLoaderContract {
    private readonly logger = getLogger('energy-override-loader');

    public constructor(
        private readonly overrideCache: EnergyOverrideCacheService
    ) {}

    public async refreshDeviceOverrides(deviceId: number): Promise<void> {
        const rows = await listClassifications(deviceId);
        this.overrideCache.energyOverrideCache.seedDevice(deviceId, rows);
    }

    public async seedAllOverrides(): Promise<void> {
        try {
            const rows =
                await EnergyOverrideLoader.listClassificationsWithRetry();
            this.seedFromRows(rows);
            this.logger.info(
                'Seeded %d energy-classification overrides',
                rows.length
            );
        } catch (e) {
            if (EnergyOverrideLoader.isMigrationPendingError(e)) {
                this.logger.debug(
                    'fm.fn_list_energy_classifications missing — leaving energy-classification cache empty for this boot.'
                );
                return;
            }
            throw e;
        }
    }

    private seedFromRows(rows: ReadonlyArray<EnergyClassificationRow>): void {
        const grouped = new Map<number, EnergyClassificationRow[]>();
        for (const row of rows) {
            const bucket = grouped.get(row.deviceId);
            if (bucket) bucket.push(row);
            else grouped.set(row.deviceId, [row]);
        }
        for (const [deviceId, bucket] of grouped) {
            this.overrideCache.energyOverrideCache.seedDevice(deviceId, bucket);
        }
    }

    // Migration commit can still show 'function missing' for ~50ms; one short retry covers it
    private static async listClassificationsWithRetry() {
        try {
            return await listClassifications();
        } catch (e) {
            if (!EnergyOverrideLoader.isMigrationPendingError(e)) throw e;
            await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
            return listClassifications();
        }
    }

    // PostgresProvider surfaces a missing function as Error('MethodNotFound').
    private static isMigrationPendingError(e: unknown): boolean {
        return e instanceof Error && e.message === 'MethodNotFound';
    }
}

const RETRY_DELAY_MS = 250;

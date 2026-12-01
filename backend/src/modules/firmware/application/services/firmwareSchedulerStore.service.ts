import {Inject, Injectable} from '@nestjs/common';
import {kv, reservation} from '@platform/redis/services/redisServices.service';

import {
    FIRMWARE_SCHEDULER_LOGGER,
    FIRMWARE_SCHEDULER_STORE_SETTINGS
} from '../types/firmware.tokens';
import {nextTargetRedisKey} from '../utils/firmwareSchedule.utils';

import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {FirmwareSchedulerStoreSettings} from '../types/firmware.interfaces';

const FIRE_CLAIM_KEY_PREFIX = 'fm:firmware-scheduler:fired:';

/** The firmware scheduler's next target and once-per-slot claims in Redis. */
@Injectable()
export class FirmwareSchedulerStoreService {
    public constructor(
        @Inject(FIRMWARE_SCHEDULER_STORE_SETTINGS)
        private readonly settings: FirmwareSchedulerStoreSettings,
        @Inject(FIRMWARE_SCHEDULER_LOGGER) private readonly logger: Logger
    ) {}

    public async loadNextTarget(): Promise<number> {
        try {
            const raw = await kv.get(
                nextTargetRedisKey(this.settings.keyPrefix)
            );
            const parsed = raw ? Number(raw) : 0;
            return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
        } catch (err) {
            this.logger.warn('failed to load persisted next-target: %s', err);
            return 0;
        }
    }

    public async saveNextTarget(ms: number): Promise<void> {
        try {
            await kv.set(
                nextTargetRedisKey(this.settings.keyPrefix),
                String(ms)
            );
        } catch (err) {
            this.logger.warn('failed to persist next-target: %s', err);
        }
    }

    // The once-per-slot claim is the authority: a stale isLeader flag after a hand-off could let two pods fire.
    public async claimFireSlot(slotMs: number): Promise<boolean> {
        const key = `${FIRE_CLAIM_KEY_PREFIX}${slotMs}`;
        try {
            const res = await reservation.reserve(
                key,
                1,
                this.settings.fireClaimTtlSec
            );
            return res.ok;
        } catch (err) {
            // Fail closed: a missed weekly run is recoverable, a double fleet-wide fan-out is not.
            this.logger.error(
                'firmware fire-slot claim failed slot=%d: %s',
                slotMs,
                err
            );
            return false;
        }
    }
}

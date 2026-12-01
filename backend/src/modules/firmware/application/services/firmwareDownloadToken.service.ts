// Token records live in Redis so a URL minted by one process downloads from any other.

import {Injectable} from '@nestjs/common';
import {kv} from '@platform/redis/services/redisServices.service';

import {
    downloadTokenKey,
    isDownloadRecord
} from '../utils/firmwareDownloadToken.utils';

import type {FirmwareDownloadRecord} from '../types/firmware.types';

const TOKEN_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Firmware download tokens in Redis. */
@Injectable()
export class FirmwareDownloadTokenService {
    public async save(
        token: string,
        record: FirmwareDownloadRecord,
        ttlMs: number
    ): Promise<void> {
        await kv.set(
            downloadTokenKey(token),
            JSON.stringify(record),
            Math.max(1, Math.ceil(ttlMs / 1000))
        );
    }

    // Null for an unknown or expired token; a Redis failure throws so the caller can answer 503.
    public async load(token: string): Promise<FirmwareDownloadRecord | null> {
        if (!TOKEN_PATTERN.test(token)) return null;
        const raw = await kv.get(downloadTokenKey(token));
        if (!raw) return null;
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return null;
        }
        if (!isDownloadRecord(parsed) || parsed.expiresAt <= Date.now())
            return null;
        return parsed;
    }

    public async delete(token: string): Promise<void> {
        await kv.delete(downloadTokenKey(token));
    }
}

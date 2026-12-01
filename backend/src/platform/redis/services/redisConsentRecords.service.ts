import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';

type FieldTypes = Readonly<Record<string, 'string' | 'number' | 'boolean'>>;

/** What RedisConsentRecords offers its takers. */
export interface RedisConsentRecordsContract
    extends Pick<RedisConsentRecords, 'parse'> {}

/** Reads stored consent records back, dropping any that no longer have the expected shape. */
@Injectable()
export class RedisConsentRecords implements RedisConsentRecordsContract {
    private readonly logger = getLogger('mcp-consent');

    private isRecordOf<T>(value: unknown, fields: FieldTypes): value is T {
        if (typeof value !== 'object' || value === null) return false;
        const record = value as Record<string, unknown>;
        return Object.entries(fields).every(
            ([field, type]) => typeof record[field] === type
        );
    }

    parse<T>(raw: string | null, fields: FieldTypes, what: string): T | null {
        if (raw === null) return null;
        let value: unknown;
        try {
            value = JSON.parse(raw);
        } catch {
            value = undefined;
        }
        if (this.isRecordOf<T>(value, fields)) return value;
        this.logger.warn('discarding a malformed MCP %s record', what);
        return null;
    }
}

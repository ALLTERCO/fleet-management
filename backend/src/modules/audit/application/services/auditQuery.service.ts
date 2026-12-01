import {Injectable} from '@nestjs/common';

import {readyAuditQuery} from './ports/auditQuery.slot';

// Reads the audit trail for the RPC and export callers.

import {callMethod} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

import type {AuditEventType, AuditLogRow} from '../../public/types/audit.types';

/** What AuditQuery offers its takers. */
interface AuditQueryContract extends Pick<AuditQuery, 'query'> {}

@Injectable()
export class AuditQuery implements AuditQueryContract {
    private readonly logger = getLogger('audit');

    public async query(params: {
        organizationId: string | null;
        from?: Date;
        to?: Date;
        eventTypes?: AuditEventType[];
        username?: string;
        shellyId?: string;
        /** Everything one agent key did — the question after an incident. */
        agentKeyId?: string;
        /** Every row from one MCP tool call. */
        correlationId?: string;
        limit?: number;
        offset?: number;
    }): Promise<AuditLogRow[]> {
        try {
            const result = await callMethod('logging.fn_audit_log_query', {
                p_organization_id: params.organizationId,
                p_from: params.from?.toISOString() || null,
                p_to: params.to?.toISOString() || null,
                p_event_types: params.eventTypes || null,
                p_username: params.username || null,
                p_shelly_id: params.shellyId || null,
                p_agent_key_id: params.agentKeyId || null,
                p_correlation_id: params.correlationId || null,
                p_limit: params.limit ?? 10000,
                p_offset: params.offset ?? 0
            });
            return result?.rows ?? [];
        } catch (err) {
            this.logger.error('Failed to query audit log', {err});
            throw err;
        }
    }
}

export function query(
    ...args: Parameters<AuditQuery['query']>
): ReturnType<AuditQuery['query']> {
    return readyAuditQuery().query(...args);
}

import {Injectable} from '@nestjs/common';

import * as AuditLogger from '../../modules/audit/public/audit.bridge';
import {AuditSink} from '../../modules/identity-access/public/ports/identityAccess.auditSink.port';

import type {AuditLogEntry} from '../../modules/audit/public/types/audit.types';
import type {
    IdentityAuditEntry,
    IdentityLoginAuditInput,
    IdentityRpcAuditInput
} from '../../modules/identity-access/public/types/identityAccess.types';

/** The audit entry of one login, with its params when given. */
function loginEntry(
    input: IdentityLoginAuditInput,
    params: unknown
): AuditLogEntry {
    return {
        ...AuditLogger.buildLoginAuditEvent(input),
        ...(params === undefined ? {} : {params})
    };
}

/** identity-access's audit port over the audit logger. */
@Injectable()
export class IdentityAccessAuditSinkAdapter extends AuditSink {
    public log(entry: IdentityAuditEntry): Promise<number | null> {
        return AuditLogger.log(entry);
    }

    public logLogin(
        username: string,
        ipAddress?: string,
        success?: boolean,
        errorMessage?: string,
        organizationId?: string,
        actorUserId?: string
    ): Promise<number | null> {
        return AuditLogger.logLogin(
            username,
            ipAddress,
            success,
            errorMessage,
            organizationId,
            actorUserId
        );
    }

    public logRpc(input: IdentityRpcAuditInput): Promise<number | null> {
        return AuditLogger.logRpc(input);
    }

    public logLoginEvent(
        input: IdentityLoginAuditInput,
        params?: unknown
    ): Promise<number | null> {
        return AuditLogger.log(loginEntry(input, params));
    }

    public logLoginEventDurable(
        input: IdentityLoginAuditInput,
        params?: unknown
    ): Promise<void> {
        return AuditLogger.logDurable(loginEntry(input, params));
    }
}

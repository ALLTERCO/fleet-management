// audit's functions for other modules (TARGET 6.1): every method forwards
// to today's internal function; nothing is kept here.
import {Injectable} from '@nestjs/common';

import {
    log as auditLoggerLog,
    logRpc as auditLoggerLogRpc
} from '../../application/services/AuditLogger';
import {AuditActionProvenance} from '../../application/services/auditActionProvenance.service';

import type {Caller} from '@platform/rpc/Caller';
import type {ActionActor} from '@platform/rpc/types/actionActor';
import type {AuditLogEntry, RpcAuditInput} from '../types/audit.types';

/** What other modules take from audit. */
@Injectable()
export class AuditFacade {
    public constructor(private readonly provenance: AuditActionProvenance) {}

    /** Queues one audit row. */
    public log(entry: AuditLogEntry): Promise<number | null> {
        return auditLoggerLog(entry);
    }

    /** Writes one RPC audit row. */
    public logRpc(input: RpcAuditInput): Promise<number | null> {
        return auditLoggerLogRpc(input);
    }

    /** Names, in a device call's audit row, who created and last changed the saved action. */
    public noteActionRun(
        sender: Caller,
        callParams: unknown,
        actionId: string | undefined
    ): Promise<void> {
        return this.provenance.noteActionRun(sender, callParams, actionId);
    }

    /** Who is acting on a saved action, as recorded in its provenance. */
    public actionActor(sender: Caller): ActionActor {
        return this.provenance.actionActor(sender);
    }

    /** One audit row for a write to the saved-action or action-variable registries. */
    public auditActionWrite(
        sender: Caller,
        write: {
            registry: string;
            key: string;
            operation: 'create' | 'update' | 'delete';
            actionId?: string | number;
            name?: string;
        }
    ): void {
        return void this.provenance.auditActionWrite(sender, write);
    }

    /** Is this registry one of the saved-action or action-variable registries. */
    public isActionRegistry(registry: string): boolean {
        return this.provenance.isActionRegistry(registry);
    }
}

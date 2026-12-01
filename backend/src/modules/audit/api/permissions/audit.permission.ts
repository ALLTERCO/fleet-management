import {Injectable} from '@nestjs/common';

import {AuditAccess} from '../../public/ports/audit.access.port';

import type {Caller} from '@platform/rpc/Caller';

/** Who may read audit rows; the permission references of the RPC methods ask it. */
@Injectable()
export class AuditPermission {
    public constructor(private readonly access: AuditAccess) {}

    /** May the sender read audit rows. */
    public canViewAuditLog(sender: Caller): boolean {
        return this.access.canViewAuditLog(sender);
    }
}

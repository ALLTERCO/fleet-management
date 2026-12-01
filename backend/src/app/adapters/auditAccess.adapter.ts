import {Injectable} from '@nestjs/common';

import {IdentityAccessFacade} from '../../modules/identity-access/public/facade/identityAccess.facade';

import type {AuditAccess} from '../../modules/audit/audit.module';
import type {Caller} from '../../platform/rpc/Caller';

/** Audit's access port over identity-access's facade. */
@Injectable()
export class AuditAccessAdapter implements AuditAccess {
    public constructor(private readonly identityAccess: IdentityAccessFacade) {}

    public canViewAuditLog(sender: Caller): boolean {
        return this.identityAccess.canViewAuditLog(sender);
    }

    public canCrossOrganizationBoundary(sender: Caller): boolean {
        return this.identityAccess.canCrossOrganizationBoundary(sender);
    }
}

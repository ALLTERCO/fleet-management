// What audit asks other modules. An abstract class, so it is also its Nest
// token; app's ports module fills it with an adapter.
import type {Caller} from '@platform/rpc/Caller';

/** Who may read audit rows; identity-access answers. */
export abstract class AuditAccess {
    public abstract canViewAuditLog(sender: Caller): boolean;

    /** May read rows of every organization, not only the sender's own. */
    public abstract canCrossOrganizationBoundary(sender: Caller): boolean;
}

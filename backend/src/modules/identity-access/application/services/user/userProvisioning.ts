// Persona lookup and identity rollback for user creation. The persona becomes
// an assignment; no identity-provider role is granted
// (rights-from-fleet-assignments-only).

import {Injectable} from '@nestjs/common';

import RpcError from '../../../../../platform/rpc/types/RpcError';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    isResourceNotFound,
    type RpcCallError
} from '../../../../../types/api/errors';
import {
    type AttachablePersona,
    loadAttachablePersona
} from '../../utils/authz/admin';
import {ZitadelService} from '../zitadel/ZitadelService';

export function requirePersonaId(personaId: unknown): string {
    if (typeof personaId !== 'string' || personaId.trim() === '') {
        throw RpcError.InvalidParams('personaId is required');
    }
    return personaId;
}

// Runs before the user is created so an unknown persona fails the call
// outright instead of leaving an account with nothing behind.
export async function resolveCreatePersona(
    personaId: unknown,
    tenantId: string
): Promise<AttachablePersona> {
    return loadAttachablePersona(requirePersonaId(personaId), tenantId);
}

/** What UserProvisioning offers its takers. */
export interface UserProvisioningContract
    extends Pick<UserProvisioning, 'withIdentityRollback'> {}

@Injectable()
export class UserProvisioning implements UserProvisioningContract {
    private readonly logger = getLogger('user-crud');

    public constructor(private readonly zitadelService: ZitadelService) {}

    // On failure, deletes the just-created identity (all-or-nothing) and rethrows
    // the original error; a failed rollback is logged, not swallowed. Both create
    // paths provision an identity first, so both need the same undo.
    async withIdentityRollback<T>(
        userId: string,
        operation: string,
        finalize: () => Promise<T>
    ): Promise<T> {
        try {
            return await finalize();
        } catch (err) {
            await this.rollbackIdentity(userId, operation, err);
            throw err;
        }
    }

    private async rollbackIdentity(
        userId: string,
        operation: string,
        cause: unknown
    ): Promise<void> {
        try {
            await this.zitadelService.deleteUser(userId);
        } catch (cleanupErr) {
            if (isResourceNotFound(cleanupErr as RpcCallError)) return;
            this.logger.error(
                '%s rollback failed for %s after %s; manual cleanup required',
                operation,
                userId,
                cause instanceof Error ? cause.message : String(cause),
                {err: cleanupErr}
            );
        }
    }
}

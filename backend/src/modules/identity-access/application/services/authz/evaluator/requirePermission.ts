import {Injectable} from '@nestjs/common';

import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {readyRequirePermission} from '../../ports/requirePermission.slot';
import {AuthzEvaluator} from './AuthzEvaluator';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {AuthzDecision} from '../../../../public/types/identityAccess.types';
import type {AuthzRequest} from '../../../utils/authz/contracts';

// Throws on a denied decision; 403 for an authenticated caller, else 401.
function orThrowDenied(
    decision: AuthzDecision,
    sender: Caller | undefined
): AuthzDecision {
    if (!decision.allowed) {
        throw RpcError.PermissionDenied(sender?.isAuthenticated() ?? false);
    }
    return decision;
}

/** What RequirePermission offers its takers. */
export interface RequirePermissionContract
    extends Pick<
        RequirePermission,
        | 'canPerform'
        | 'canPerformAsync'
        | 'requirePermission'
        | 'requirePermissionAsync'
    > {}

@Injectable()
export class RequirePermission implements RequirePermissionContract {
    private defaultEvaluator: AuthzEvaluator | undefined;

    canPerform(
        sender: Caller | undefined,
        request: AuthzRequest
    ): AuthzDecision {
        return this.getDefaultEvaluator().canPerform(sender, request);
    }

    canPerformAsync(
        sender: Caller | undefined,
        request: AuthzRequest
    ): Promise<AuthzDecision> {
        return this.getDefaultEvaluator().canPerformAsync(sender, request);
    }

    requirePermission(
        sender: Caller | undefined,
        request: AuthzRequest
    ): AuthzDecision {
        return orThrowDenied(this.canPerform(sender, request), sender);
    }

    async requirePermissionAsync(
        sender: Caller | undefined,
        request: AuthzRequest
    ): Promise<AuthzDecision> {
        return orThrowDenied(
            await this.canPerformAsync(sender, request),
            sender
        );
    }

    private getDefaultEvaluator(): AuthzEvaluator {
        this.defaultEvaluator ??= new AuthzEvaluator();
        return this.defaultEvaluator;
    }
}

export function canPerform(
    sender: Caller | undefined,
    request: AuthzRequest
): AuthzDecision {
    return readyRequirePermission().canPerform(sender, request);
}

export function canPerformAsync(
    sender: Caller | undefined,
    request: AuthzRequest
): Promise<AuthzDecision> {
    return readyRequirePermission().canPerformAsync(sender, request);
}

export function requirePermission(
    sender: Caller | undefined,
    request: AuthzRequest
): AuthzDecision {
    return readyRequirePermission().requirePermission(sender, request);
}

export function requirePermissionAsync(
    sender: Caller | undefined,
    request: AuthzRequest
): Promise<AuthzDecision> {
    return readyRequirePermission().requirePermissionAsync(sender, request);
}

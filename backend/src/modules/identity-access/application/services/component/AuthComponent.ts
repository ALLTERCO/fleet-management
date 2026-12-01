import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {
    classifyByCode,
    recordOutcome,
    withOutcomeCounter
} from '../../../../../platform/rpc/services/rpcOutcomeCounter';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {
    AUTH_DESCRIBE,
    type AuthMintScopedTokenParams,
    type AuthMintScopedTokenResult
} from '../../../../../types/api/auth';
import {AuthMintScopedTokenParamsSchemaDto} from '../../../../../types/api/auth.params.dto';
import {DOMAIN_ERRORS} from '../../../../../types/api/errors';
import {parsePurpose} from '../auth/scopedTokenAccess';
import {mintScopedToken} from '../auth/scopedTokenRepo';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../types/api/_describe';

interface Config {
    viewer_visible: boolean;
}

const DEFAULT_TTL_SEC = 300;
const MAX_TTL_SEC = 1800;

const MINT_METRIC = 'auth_mint_scoped_token_total';
const UNAUTHORIZED_CODE = -32000;
const INVALID_PARAMS_CODE = -32602;
const PERMISSION_DENIED_CODE = DOMAIN_ERRORS.PermissionDenied.code;

function rejectIfBoundedPat(sender: Caller): void {
    if (!sender.hasCredentialBoundary()) return;
    recordOutcome(MINT_METRIC, 'bounded_pat_rejected');
    throw RpcError.Unauthorized();
}

function rejectIfUnauthenticated(sender: Caller): string {
    const actorId = sender.getUserId();
    if (!actorId) throw RpcError.Unauthorized();
    return actorId;
}

// A token never grants more than its issuer holds. The purpose names the
// permission the token will carry, so the issuer must already pass the same
// gate the unlocked RPC applies.
async function rejectIfPurposeNotHeld(
    purpose: string,
    sender: Caller
): Promise<void> {
    const parsed = parsePurpose(purpose);
    if (!parsed) throw RpcError.InvalidParams(`unknown purpose ${purpose}`);
    const held = await sender.evaluateComponentPermissionAsync({
        component: parsed.component,
        operation: parsed.operation
    });
    if (!held) throw RpcError.PermissionDenied(sender.isAuthenticated());
}

// Map only known RpcError shapes; anything else (PG outage, network) lands
// as 'error' so oncall is not misled by an 'unauthorized' label.
const MINT_OUTCOME_BY_CODE: Record<number, string> = {
    [UNAUTHORIZED_CODE]: 'unauthorized',
    [DOMAIN_ERRORS.OrgScopeRequired.code]: 'unauthorized',
    [PERMISSION_DENIED_CODE]: 'forbidden',
    [INVALID_PARAMS_CODE]: 'invalid_params'
};

const classifyMint = classifyByCode(MINT_OUTCOME_BY_CODE);

@Injectable()
export default class AuthComponent extends Component<Config> {
    constructor() {
        super('auth', {viewer_visible: false});
    }

    protected override getDefaultConfig(): Config {
        return {viewer_visible: false};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return AUTH_DESCRIBE;
    }

    // requireOrganizationId() throws Unauthorized when the caller has no orgId.
    // The token carries exactly the purpose's permission, so minting demands
    // that the caller already holds it.
    @Component.Expose('MintScopedToken', {
        params: AuthMintScopedTokenParamsSchemaDto
    })
    @Component.NoPermissions
    async mintScopedToken(
        p: AuthMintScopedTokenParamsSchemaDto,
        sender: Caller
    ): Promise<AuthMintScopedTokenResult> {
        // Pre-check increments its own outcome before the helper sees the throw,
        // because every other failure path here is indistinguishable as
        // RpcError.Unauthorized.
        rejectIfBoundedPat(sender);
        return withOutcomeCounter({
            metric: MINT_METRIC,
            classify: classifyMint,
            run: () => this.#mintAuthorized(p, sender)
        });
    }

    async #mintAuthorized(
        p: AuthMintScopedTokenParams,
        sender: Caller
    ): Promise<AuthMintScopedTokenResult> {
        const organizationId = requireOrganizationId(sender, p);
        const actorId = rejectIfUnauthenticated(sender);
        await rejectIfPurposeNotHeld(p.purpose, sender);
        const ttlSec = Math.min(p.ttlSec ?? DEFAULT_TTL_SEC, MAX_TTL_SEC);
        return mintScopedToken({
            organizationId,
            issuedBy: actorId,
            purpose: p.purpose,
            ttlSeconds: ttlSec
        });
    }
}

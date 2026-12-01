import {
    AUTHZ_AUDIT_DESCRIBE,
    AUTHZ_AUDIT_LIST_PARAMS_SCHEMA,
    type AuthzAuditEntry,
    type AuthzAuditListParams
} from '@contracts/authz_audit';
import {PermissionPolicy} from '@platform/rpc/types/rpcPorts';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {AuthzAuditReads} from '../../application/types/audit.interfaces';
import {AUTHZ_AUDIT_RPC} from '../dto/auditRpc.dto';
import {AUDIT_PERMISSION} from '../permissions/auditRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {ListResponse} from '@platform/rpc/utils/listResponse';

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

/** authz_audit.* RPC methods: read-only over organization.authz_audit. */
@RpcController({
    name: AUTHZ_AUDIT_RPC.namespace,
    config: AUTHZ_AUDIT_RPC.config
})
export class AuditAuthzRpc {
    public constructor(
        private readonly policy: PermissionPolicy,
        private readonly reads: AuthzAuditReads
    ) {}

    @NoRecord()
    @RpcMethod(AUTHZ_AUDIT_RPC.method.Describe)
    @RequirePermission(AUDIT_PERMISSION.open)
    public describe(): DescribeOutput {
        return AUTHZ_AUDIT_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(AUTHZ_AUDIT_RPC.method.List)
    @RequirePermission(AUDIT_PERMISSION.viewAuditLog)
    public async list(
        params: unknown,
        sender: Caller
    ): Promise<ListResponse<AuthzAuditEntry>> {
        const p = validateOrThrow<AuthzAuditListParams>(
            params,
            AUTHZ_AUDIT_LIST_PARAMS_SCHEMA
        );
        const orgId = this.policy.requireOrganizationId(sender);
        const limit = Math.min(p.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
        const offset = p.offset ?? 0;
        const {rows, total} = await this.reads.page(orgId, p, limit, offset);
        return buildListResponse(rows, total, limit, offset);
    }
}

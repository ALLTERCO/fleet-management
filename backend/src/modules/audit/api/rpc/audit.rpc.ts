import {
    AUDIT_DESCRIBE,
    AUDIT_EXPORT_PARAMS_SCHEMA,
    AUDIT_QUERY_PARAMS_SCHEMA,
    type AuditQueryParams
} from '@contracts/audit';
import {
    assertOrderedRange,
    parseDateParam,
    tenantReadScope
} from '@platform/rpc/component/readQuerySupport';
import RpcError from '@platform/rpc/types/RpcError';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {
    NoRecord,
    RequirePermission,
    RpcAlias,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    getAuditDownloadPath,
    getAuditDownloadTicketPath
} from '../../application/services/auditExportTicket.service';
import {query} from '../../application/services/auditQuery.service';
import {AuditCsvExports} from '../../application/types/audit.interfaces';
import {AuditAccess} from '../../public/ports/audit.access.port';
import {AUDIT_RPC} from '../dto/auditRpc.dto';
import {AUDIT_PERMISSION} from '../permissions/auditRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {ListResponse} from '@platform/rpc/utils/listResponse';
import type {AuditEventType, AuditLogRow} from '../../public/types/audit.types';

interface AuditExportResult {
    filename: string;
    downloadUrl: string;
    downloadTicketUrl: string;
    rows: number;
    generated: string;
}

/** audit.* RPC methods: check the call, hand the work to a service. */
@RpcController({name: AUDIT_RPC.namespace, config: AUDIT_RPC.config})
export class AuditRpc {
    public constructor(
        private readonly auditAccess: AuditAccess,
        private readonly csvExports: AuditCsvExports
    ) {}

    @NoRecord()
    @RpcMethod(AUDIT_RPC.method.Describe)
    @RequirePermission(AUDIT_PERMISSION.open)
    public describe(): DescribeOutput {
        return AUDIT_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(AUDIT_RPC.method.Query)
    @RpcAlias(AUDIT_RPC.legacy.Query)
    @RequirePermission(AUDIT_PERMISSION.viewAuditLog)
    public async query(
        rawParams: unknown,
        sender: Caller
    ): Promise<ListResponse<AuditLogRow>> {
        const params = validateOrThrow<AuditQueryParams>(
            rawParams,
            AUDIT_QUERY_PARAMS_SCHEMA
        );
        const limit = params.limit ?? 200;
        const offset = params.offset ?? 0;
        const from = parseDateParam(params.from, 'from');
        const to = parseDateParam(params.to, 'to');
        assertOrderedRange(from, to);

        const rows = await query({
            organizationId: tenantReadScope(sender),
            from,
            to,
            eventTypes: params.eventTypes as AuditEventType[],
            username: params.username,
            shellyId: params.shellyId,
            agentKeyId: params.agentKeyId,
            correlationId: params.correlationId,
            limit,
            offset
        });
        // Total is estimated — rows.length === limit means there may be more
        const hasMore = rows.length >= limit;
        return buildListResponse(
            rows,
            hasMore ? offset + rows.length + 1 : offset + rows.length,
            limit,
            offset
        );
    }

    @NoRecord()
    @RpcMethod(AUDIT_RPC.method.Export)
    @RpcAlias(AUDIT_RPC.legacy.Export)
    @RequirePermission(AUDIT_PERMISSION.viewAuditLog)
    public async export(
        rawParams: unknown,
        sender: Caller
    ): Promise<AuditExportResult> {
        const params = validateOrThrow<{
            from: string;
            to: string;
            eventTypes?: string[];
        }>(rawParams, AUDIT_EXPORT_PARAMS_SCHEMA);
        const timestamp = Date.now();
        const {from, to} = this.exportRange(params, timestamp);
        // Fail-loud if the caller has no resolved user — without an
        // owner the export would still write to disk and then be
        // permanently undownloadable (every route check would 403).
        const ownerId = sender.getUser()?.userId;
        if (!ownerId) {
            throw RpcError.InvalidParams(
                'audit.Export: no user identity on sender'
            );
        }
        const {filename, rows} = await this.csvExports.write({
            timestamp,
            tenantSegment: this.tenantSegment(sender),
            ownerId,
            organizationScope: () => tenantReadScope(sender),
            from,
            to,
            eventTypes: params.eventTypes as AuditEventType[]
        });
        return {
            filename,
            downloadUrl: getAuditDownloadPath(filename),
            downloadTicketUrl: getAuditDownloadTicketPath(filename),
            rows,
            generated: new Date().toISOString()
        };
    }

    // A range ending in the future is cut at the moment the export started.
    private exportRange(
        params: {from: string; to: string},
        timestamp: number
    ): {from: Date; to: Date} {
        const exportStartedAt = new Date(timestamp);
        const requestedFrom = parseDateParam(params.from, 'from', {
            required: true
        })!;
        const requestedTo = parseDateParam(params.to, 'to', {
            required: true
        })!;
        const effectiveTo =
            requestedTo.getTime() > exportStartedAt.getTime()
                ? exportStartedAt
                : requestedTo;
        assertOrderedRange(requestedFrom, effectiveTo);
        return {from: requestedFrom, to: effectiveTo};
    }

    private tenantSegment(sender: Caller): string {
        return this.auditAccess.canCrossOrganizationBoundary(sender)
            ? 'fleet'
            : (sender.getOrganizationId() ?? 'fleet');
    }
}

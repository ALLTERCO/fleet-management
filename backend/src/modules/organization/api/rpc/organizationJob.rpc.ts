import {
    JOB_DESCRIBE,
    JOB_LIST_ACTIVE_PARAMS_SCHEMA,
    type OperationJobControlParams,
    type OperationJobListActiveParams,
    type OperationJobSnapshot
} from '@contracts/job';
import {
    JobControlParamsSchemaDto,
    JobGetParamsSchemaDto
} from '@contracts/job.params.dto';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    cancelJob,
    getJob,
    jobCapabilitiesFor,
    listActiveJobs,
    resumeJob
} from '../../application/services/jobs/repository';
import {JOB_RPC} from '../dto/organizationRpc.dto';
import {ORGANIZATION_PERMISSION} from '../permissions/organizationRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** job.* RPC methods: check the call, read and control the organization's jobs. */
@RpcController({name: JOB_RPC.namespace})
export class OrganizationJobRpc {
    public constructor(private readonly identityAccess: IdentityAccessFacade) {}

    @NoRecord()
    @RpcMethod(JOB_RPC.method.Describe)
    @RequirePermission(ORGANIZATION_PERMISSION.open)
    public describe(): DescribeOutput {
        return JOB_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(JOB_RPC.method.ListActive)
    @RequirePermission(ORGANIZATION_PERMISSION.viewJobs)
    public async listActive(params: unknown, sender: Caller) {
        const p = validateOrThrow<OperationJobListActiveParams>(
            params ?? {},
            JOB_LIST_ACTIVE_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        const items = await listActiveJobs({
            tenantId: orgId,
            kinds: p.kinds,
            limit: p.limit
        });
        return buildListResponse(items, items.length, p.limit ?? 50, 0);
    }

    @NoRecord()
    @RpcMethod(JOB_RPC.method.Get, {params: JobGetParamsSchemaDto})
    @RequirePermission(ORGANIZATION_PERMISSION.viewJobs)
    public async get(p: JobGetParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const job = await getJob({
            tenantId: orgId,
            jobId: p.jobId,
            kind: p.kind
        });
        if (!job) throw RpcError.NotFound('job');
        return job;
    }

    private async controlledJob(
        p: OperationJobControlParams,
        sender: Caller
    ): Promise<{
        params: OperationJobControlParams;
        tenantId: string;
        job: OperationJobSnapshot;
    }> {
        const tenantId = requireOrganizationId(sender);
        const job = await getJob({
            tenantId,
            jobId: p.jobId,
            kind: p.kind
        });
        if (!job) throw RpcError.NotFound('job');
        return {params: p, tenantId, job};
    }

    @NoRecord()
    @RpcMethod(JOB_RPC.method.Capabilities, {params: JobControlParamsSchemaDto})
    @RequirePermission(ORGANIZATION_PERMISSION.viewJobs)
    public async capabilities(p: JobControlParamsSchemaDto, sender: Caller) {
        const {job, tenantId} = await this.controlledJob(p, sender);
        return await jobCapabilitiesFor(
            this.identityAccess,
            job,
            tenantId,
            sender
        );
    }

    @RpcMethod(JOB_RPC.method.Cancel, {params: JobControlParamsSchemaDto})
    @RequirePermission(ORGANIZATION_PERMISSION.viewJobs)
    public async cancel(p: JobControlParamsSchemaDto, sender: Caller) {
        const {job, tenantId} = await this.controlledJob(p, sender);
        const capabilities = await jobCapabilitiesFor(
            this.identityAccess,
            job,
            tenantId,
            sender
        );
        if (!capabilities.cancel.supported) {
            throw RpcError.InvalidParams(
                capabilities.cancel.reason ?? 'job cannot be cancelled'
            );
        }
        await cancelJob({
            tenantId,
            jobId: job.id,
            kind: job.kind
        });
        const updated = await getJob({tenantId, jobId: job.id, kind: job.kind});
        if (!updated) throw RpcError.NotFound('job');
        return updated;
    }

    @RpcMethod(JOB_RPC.method.Resume, {params: JobControlParamsSchemaDto})
    @RequirePermission(ORGANIZATION_PERMISSION.viewJobs)
    public async resume(p: JobControlParamsSchemaDto, sender: Caller) {
        const {job, tenantId} = await this.controlledJob(p, sender);
        const capabilities = await jobCapabilitiesFor(
            this.identityAccess,
            job,
            tenantId,
            sender
        );
        if (!capabilities.resume.supported) {
            throw RpcError.InvalidParams(
                capabilities.resume.reason ?? 'job cannot be resumed'
            );
        }
        await resumeJob({
            tenantId,
            jobId: job.id,
            kind: job.kind
        });
        const updated = await getJob({tenantId, jobId: job.id, kind: job.kind});
        if (!updated) throw RpcError.NotFound('job');
        return updated;
    }
}

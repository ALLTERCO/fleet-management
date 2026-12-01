import {Injectable} from '@nestjs/common';

import {OrganizationLifecycleRequests} from '../../modules/organization/public/ports/organization.lifecycleRequests.port';
import * as organizationExportJobs from '../../modules/organization-lifecycle/application/services/organizationExportJobs';
import * as organizationLifecycleRequests from '../../modules/organization-lifecycle/application/services/organizationLifecycleRequests';
import {OrganizationDeletionRequests} from '../../modules/organization-lifecycle/application/services/organizationLifecycleRequests';

import type {Caller} from '../../platform/rpc/Caller';
import type {
    OrganizationDeletionRequest,
    OrganizationDeletionRequestList,
    OrganizationExportJob
} from '../../types/api/organization';

/** organization's lifecycle-requests port over organization-lifecycle's request code. */
@Injectable()
export class OrganizationLifecycleRequestsAdapter
    implements OrganizationLifecycleRequests
{
    public constructor(
        private readonly deletionRequests: OrganizationDeletionRequests
    ) {}

    public requestOrganizationExport(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationExportJob> {
        return organizationExportJobs.requestOrganizationExport(params, sender);
    }

    public getOrganizationExport(
        params: unknown,
        sender: Caller
    ): Promise<{job: OrganizationExportJob | null}> {
        return organizationExportJobs.getOrganizationExport(params, sender);
    }

    public getDeletionEligibility(
        params: unknown,
        sender: Caller
    ): Promise<{
        eligible: boolean;
        reason: string;
        ownerUserId: string | null;
    }> {
        return this.deletionRequests.getDeletionEligibility(params, sender);
    }

    public assignDeletionOwner(
        params: unknown,
        sender: Caller
    ): Promise<{ownerUserId: string}> {
        return organizationLifecycleRequests.assignDeletionOwner(
            params,
            sender
        );
    }

    public transferDeletionOwner(
        params: unknown,
        sender: Caller
    ): Promise<{ownerUserId: string}> {
        return organizationLifecycleRequests.transferDeletionOwner(
            params,
            sender
        );
    }

    public requestDeletion(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequest> {
        return this.deletionRequests.requestDeletion(params, sender);
    }

    public listDeletionRequests(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequestList> {
        return organizationLifecycleRequests.listDeletionRequests(
            params,
            sender
        );
    }

    public cancelDeletionRequest(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequest> {
        return organizationLifecycleRequests.cancelDeletionRequest(
            params,
            sender
        );
    }
}

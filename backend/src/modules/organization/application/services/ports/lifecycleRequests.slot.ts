// The slot behind organization's lifecycle-requests port; app wiring fills it before boot.
import {OrganizationLifecycleUnwiredError} from '../../types/organizationLifecycleUnwired.error';

import type {
    OrganizationDeletionRequest,
    OrganizationDeletionRequestList,
    OrganizationExportJob
} from '@contracts/organization';
import type {Caller} from '@platform/rpc/Caller';
import type {OrganizationLifecycleRequests} from '../../../public/ports/organization.lifecycleRequests.port';

// One slot, filled by app wiring before boot.
const slot: {requests?: OrganizationLifecycleRequests} = {};

export function setOrganizationLifecycleRequests(
    requests: OrganizationLifecycleRequests | undefined
): void {
    slot.requests = requests;
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function requestOrganizationExport(
    params: unknown,
    sender: Caller
): Promise<OrganizationExportJob> {
    return slot.requests
        ? slot.requests.requestOrganizationExport(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('RequestExport')
          );
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function getOrganizationExport(
    params: unknown,
    sender: Caller
): Promise<{job: OrganizationExportJob | null}> {
    return slot.requests
        ? slot.requests.getOrganizationExport(params, sender)
        : Promise.reject(new OrganizationLifecycleUnwiredError('GetExport'));
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function getDeletionEligibility(
    params: unknown,
    sender: Caller
): Promise<{eligible: boolean; reason: string; ownerUserId: string | null}> {
    return slot.requests
        ? slot.requests.getDeletionEligibility(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('GetDeletionEligibility')
          );
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function assignDeletionOwner(
    params: unknown,
    sender: Caller
): Promise<{ownerUserId: string}> {
    return slot.requests
        ? slot.requests.assignDeletionOwner(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('AssignDeletionOwner')
          );
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function transferDeletionOwner(
    params: unknown,
    sender: Caller
): Promise<{ownerUserId: string}> {
    return slot.requests
        ? slot.requests.transferDeletionOwner(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('TransferDeletionOwner')
          );
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function requestDeletion(
    params: unknown,
    sender: Caller
): Promise<OrganizationDeletionRequest> {
    return slot.requests
        ? slot.requests.requestDeletion(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('RequestDeletion')
          );
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function listDeletionRequests(
    params: unknown,
    sender: Caller
): Promise<OrganizationDeletionRequestList> {
    return slot.requests
        ? slot.requests.listDeletionRequests(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('ListDeletionRequests')
          );
}

/** Forwards to organization-lifecycle; rejects with OrganizationLifecycleUnwiredError while unset. */
export function cancelDeletionRequest(
    params: unknown,
    sender: Caller
): Promise<OrganizationDeletionRequest> {
    return slot.requests
        ? slot.requests.cancelDeletionRequest(params, sender)
        : Promise.reject(
              new OrganizationLifecycleUnwiredError('CancelDeletionRequest')
          );
}

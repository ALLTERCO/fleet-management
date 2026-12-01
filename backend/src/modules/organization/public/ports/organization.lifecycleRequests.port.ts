// What organization's RPC component asks organization-lifecycle for; app provides the adapter and fills the slot.

import type {
    OrganizationDeletionRequest,
    OrganizationDeletionRequestList,
    OrganizationExportJob
} from '@contracts/organization';
import type {Caller} from '@platform/rpc/Caller';

/** The lifecycle requests organization's RPC component forwards to organization-lifecycle. */
export abstract class OrganizationLifecycleRequests {
    /** Admits (or returns the existing) export job for the sender's organization. */
    public abstract requestOrganizationExport(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationExportJob>;

    /** Reads the sender's export job, or null when there is none. */
    public abstract getOrganizationExport(
        params: unknown,
        sender: Caller
    ): Promise<{job: OrganizationExportJob | null}>;

    /** Whether the sender's organization may be deleted now, and who owns the deletion. */
    public abstract getDeletionEligibility(
        params: unknown,
        sender: Caller
    ): Promise<{eligible: boolean; reason: string; ownerUserId: string | null}>;

    /** Assigns the deletion owner of the sender's organization. */
    public abstract assignDeletionOwner(
        params: unknown,
        sender: Caller
    ): Promise<{ownerUserId: string}>;

    /** Hands the deletion ownership of the sender's organization to another user. */
    public abstract transferDeletionOwner(
        params: unknown,
        sender: Caller
    ): Promise<{ownerUserId: string}>;

    /** Files a deletion request for the sender's organization. */
    public abstract requestDeletion(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequest>;

    /** Lists the deletion requests of the sender's organization. */
    public abstract listDeletionRequests(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequestList>;

    /** Cancels a pending deletion request of the sender's organization. */
    public abstract cancelDeletionRequest(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequest>;
}

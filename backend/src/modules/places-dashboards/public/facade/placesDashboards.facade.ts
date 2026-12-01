// Every method forwards to the internal function with default deps; nothing is kept here
import {Injectable} from '@nestjs/common';

import {assertAssetBelongsToOrg} from '../../adapters/repositories/asset/assetRepository';
import {DashboardRegistry} from '../../application/services/dashboardRegistry';
import {processBackupImportUpload} from '../../application/services/uploads/fileTransfer';
import {
    consumeUploadTicket,
    issueUploadTicket,
    uploadTicketResponse,
    uploadTicketUserFromSender
} from '../../application/services/uploadTickets';

import type {Caller} from '@platform/rpc/Caller';
import type {
    IssuedUploadTicket,
    UploadTicket,
    UploadTicketKind,
    UploadTicketPayload,
    UploadTicketUser
} from '../types/placesDashboards.types';

/** What other modules take from places-dashboards. */
@Injectable()
export class PlacesDashboardsFacade {
    public constructor(private readonly dashboardRegistry: DashboardRegistry) {}

    /** True when the dashboard exists and belongs to the organization. */
    public dashboardBelongsToOrg(
        dashboardId: number,
        organizationId: string
    ): Promise<boolean> {
        return this.dashboardRegistry.dashboardBelongsToOrg(
            dashboardId,
            organizationId
        );
    }

    /** Resolves when the asset is absent or owned by the organization; throws ResourceNotFound otherwise. */
    public assertAssetBelongsToOrg(
        organizationId: string,
        assetId: string | null | undefined
    ): Promise<void> {
        return assertAssetBelongsToOrg(organizationId, assetId);
    }

    /** Stores a one-time upload ticket and returns it with its token. */
    public issueUploadTicket(input: {
        kind: UploadTicketKind;
        user?: UploadTicketUser;
        payload?: UploadTicketPayload;
    }): Promise<IssuedUploadTicket> {
        return issueUploadTicket(input);
    }

    /** Uses up a one-time ticket; null when it is unknown, expired or not for this kind and user. */
    public consumeUploadTicket(input: {
        token: unknown;
        kind: UploadTicketKind;
        user?: UploadTicketUser;
        payload?: UploadTicketPayload;
    }): Promise<UploadTicket | null> {
        return consumeUploadTicket(input);
    }

    /** The RPC response body for an issued ticket. */
    public uploadTicketResponse(
        ticket: IssuedUploadTicket
    ): ReturnType<typeof uploadTicketResponse> {
        return uploadTicketResponse(ticket);
    }

    /** The ticket owner taken from the RPC sender. */
    public uploadTicketUserFromSender(
        sender: Caller
    ): ReturnType<typeof uploadTicketUserFromSender> {
        return uploadTicketUserFromSender(sender);
    }

    /** Imports an uploaded backup file and returns the created backup. */
    public processBackupImportUpload(input: {
        filePath: string;
        organizationId: string | null;
        sender: Caller;
        requestedName?: string;
        originalFileName: string;
    }): Promise<Record<string, unknown>> {
        return processBackupImportUpload(input);
    }
}

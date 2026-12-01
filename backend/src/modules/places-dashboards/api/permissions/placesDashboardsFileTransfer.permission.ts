import {
    FILE_TRANSFER_BEGIN_PARAMS_SCHEMA,
    FILE_TRANSFER_READ_CHUNK_PARAMS_SCHEMA,
    FILE_TRANSFER_UPLOAD_PARAMS_SCHEMA,
    type FileTransferBeginParams,
    type FileTransferReadChunkParams,
    type FileTransferUploadParams
} from '@contracts/fileTransfer';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {getOwnedFileTransfer} from '../../application/services/uploads/fileTransfer';

import type {Caller} from '@platform/rpc/Caller';

/** Who may start, read and finish a file transfer; the permission references ask it. */
@Injectable()
export class PlacesDashboardsFileTransferPermission {
    public constructor(private readonly identityAccess: IdentityAccessFacade) {}

    private componentPermission(
        sender: Caller,
        component: 'devices' | 'groups' | 'locations' | 'notifications',
        operation: 'create' | 'read' | 'update',
        itemId?: string | number
    ): boolean {
        return this.identityAccess.isComponentPermissionAllowed(
            this.identityAccess.canPerformComponentOperation(
                sender,
                component,
                operation,
                itemId
            )
        );
    }

    private async canBeginFloorPlan(
        sender: Caller,
        params: FileTransferBeginParams
    ): Promise<boolean> {
        const {identityAccess} = this;
        return Boolean(
            params.target?.locationId &&
                identityAccess.isComponentPermissionAllowed(
                    await identityAccess.canPerformComponentOperationAsync(
                        sender,
                        'locations',
                        'update',
                        params.target.locationId
                    )
                )
        );
    }

    private async canBeginVisualAsset(
        sender: Caller,
        params: FileTransferBeginParams
    ): Promise<boolean> {
        const {identityAccess} = this;
        const resourceId = params.target?.resourceId;
        const resourceKind = params.target?.resourceKind;
        if (!resourceId || !resourceKind) return false;
        const component = resourceKind === 'group' ? 'groups' : 'devices';
        const itemId =
            resourceKind === 'group' && /^\d+$/.test(resourceId)
                ? Number.parseInt(resourceId, 10)
                : resourceId;
        return identityAccess.isComponentPermissionAllowed(
            await identityAccess.canPerformComponentOperationAsync(
                sender,
                component,
                'update',
                itemId
            )
        );
    }

    private async canReadFloorPlan(
        sender: Caller,
        artifactId: string
    ): Promise<boolean> {
        const {identityAccess} = this;
        const match = /^([1-9]\d*):/.exec(artifactId);
        return Boolean(
            match &&
                identityAccess.isComponentPermissionAllowed(
                    await identityAccess.canPerformComponentOperationAsync(
                        sender,
                        'locations',
                        'read',
                        Number.parseInt(match[1], 10)
                    )
                )
        );
    }

    /** May the sender start a transfer of the kind the params name. */
    public async canBegin(
        sender: Caller,
        rawParams: unknown
    ): Promise<boolean> {
        const {identityAccess} = this;
        const params = validateOrThrow<FileTransferBeginParams>(
            rawParams,
            FILE_TRANSFER_BEGIN_PARAMS_SCHEMA
        );
        if (!identityAccess.canUseAuthenticatedWrite(sender)) return false;
        switch (params.kind) {
            case 'backup_import':
                return this.componentPermission(sender, 'devices', 'update');
            case 'firmware':
                return identityAccess.canCrossOrganizationBoundary(sender);
            case 'background':
            case 'report_image':
                return identityAccess.canManageSharedMediaAssets(sender);
            case 'profile_picture':
                return Boolean(
                    params.target?.username &&
                        (params.target.username ===
                            sender.getUser()?.username ||
                            identityAccess.canCrossOrganizationBoundary(sender))
                );
            case 'email_asset':
                return (
                    this.componentPermission(
                        sender,
                        'notifications',
                        'create'
                    ) ||
                    this.componentPermission(sender, 'notifications', 'update')
                );
            case 'floor_plan':
                return this.canBeginFloorPlan(sender, params);
            case 'visual_asset':
                return this.canBeginVisualAsset(sender, params);
        }
    }

    /** May the sender read a chunk of the artifact the params name. */
    public async canRead(sender: Caller, rawParams: unknown): Promise<boolean> {
        const {identityAccess} = this;
        const params = validateOrThrow<FileTransferReadChunkParams>(
            rawParams,
            FILE_TRANSFER_READ_CHUNK_PARAMS_SCHEMA
        );
        if (!identityAccess.canUseAuthenticatedRead(sender)) return false;
        switch (params.kind) {
            case 'backup':
                // The archive holds device configuration, so it needs the same right as a restore.
                return this.componentPermission(sender, 'devices', 'update');
            case 'visual_asset':
                return this.componentPermission(sender, 'devices', 'read');
            case 'firmware_library':
            case 'firmware_temporary':
                return this.componentPermission(sender, 'devices', 'update');
            case 'report_export':
                return true;
            case 'audit_export':
                return identityAccess.canViewAuditLog(sender);
            case 'email_asset':
                return this.componentPermission(
                    sender,
                    'notifications',
                    'read'
                );
            case 'background':
            case 'report_image':
                return identityAccess.canViewSharedMediaAssets(sender);
            case 'profile_picture':
                return (
                    params.artifactId === sender.getUser()?.username ||
                    identityAccess.canCrossOrganizationBoundary(sender)
                );
            case 'floor_plan':
                return this.canReadFloorPlan(sender, params.artifactId);
        }
    }

    /** May the sender finish the transfer the params name: the same right that started it. */
    public async canFinalize(
        sender: Caller,
        rawParams: unknown
    ): Promise<boolean> {
        const params = validateOrThrow<FileTransferUploadParams>(
            rawParams,
            FILE_TRANSFER_UPLOAD_PARAMS_SCHEMA
        );
        const session = await getOwnedFileTransfer(params, sender);
        return this.canBegin(sender, {
            kind: session.kind,
            fileName: session.fileName,
            sizeBytes: session.sizeBytes,
            sha256: session.expectedSha256,
            contentType: session.contentType,
            target: session.target,
            options: session.options
        });
    }
}

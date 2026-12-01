import {
    ASSET_DELETE_PARAMS_SCHEMA,
    ASSET_DESCRIBE,
    ASSET_LIST_PARAMS_SCHEMA,
    ASSET_MIGRATE_IMAGES_PARAMS_SCHEMA,
    ASSET_READ_CHUNK_PARAMS_SCHEMA,
    ASSET_SET_LABEL_PARAMS_SCHEMA,
    ASSET_UPLOAD_PARAMS_SCHEMA,
    type AssetDeleteParams,
    type AssetDeleteResult,
    type AssetListParams,
    type AssetListResult,
    type AssetMigrateImagesParams,
    type AssetReadChunkParams,
    type AssetReadChunkResult,
    type AssetSetLabelParams,
    type AssetUploadParams,
    type VisualAssetDto
} from '@contracts/asset';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {AssetLibrary} from '../../application/services/asset/assetLibrary';
import {AssetTransfer} from '../../application/services/asset/assetTransfer';
import {ImageMigration} from '../../application/services/asset/imageMigration';
import {ASSET_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {ImageMigrationResult} from '../../application/types/placesDashboardsImageMigration.types';

/** asset.* RPC methods: check the call, hand the work to the asset services. */
@RpcController({name: ASSET_RPC.namespace, config: ASSET_RPC.config})
export class PlacesDashboardsAssetRpc {
    public constructor(
        private readonly imageMigration: ImageMigration,
        private readonly assetTransfer: AssetTransfer,
        private readonly assetLibrary: AssetLibrary
    ) {}

    @NoRecord()
    @RpcMethod(ASSET_RPC.method.Describe)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public describe(): DescribeOutput {
        return ASSET_DESCRIBE;
    }

    @RpcMethod(ASSET_RPC.method.Upload)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDevices)
    public async upload(
        params: unknown,
        sender: Caller
    ): Promise<VisualAssetDto> {
        const p = validateOrThrow<AssetUploadParams>(
            params,
            ASSET_UPLOAD_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        const uploadedBy =
            sender.getUser()?.username ?? sender.getUserId() ?? 'unknown';
        return this.assetTransfer.uploadAssetBase64({
            organizationId,
            uploadedBy,
            contentType: p.contentType,
            data: p.data,
            label: p.label,
            context: p.context
        });
    }

    @RpcMethod(ASSET_RPC.method.ReadChunk)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevicesComponent)
    public async readChunk(
        params: unknown,
        sender: Caller
    ): Promise<AssetReadChunkResult> {
        const p = validateOrThrow<AssetReadChunkParams>(
            params,
            ASSET_READ_CHUNK_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return this.assetTransfer.readAssetChunk({
            organizationId,
            assetId: p.id,
            offset: p.offset,
            maxBytes: p.maxBytes
        });
    }

    @RpcMethod(ASSET_RPC.method.List)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevices)
    public async list(
        params: unknown,
        sender: Caller
    ): Promise<AssetListResult> {
        const p = validateOrThrow<AssetListParams>(
            params ?? {},
            ASSET_LIST_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        return this.assetLibrary.list(organizationId, p);
    }

    @RpcMethod(ASSET_RPC.method.SetLabel)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDevicesComponent)
    public async setLabel(
        params: unknown,
        sender: Caller
    ): Promise<VisualAssetDto> {
        const p = validateOrThrow<AssetSetLabelParams>(
            params,
            ASSET_SET_LABEL_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        const asset = await this.assetLibrary.setLabel(
            organizationId,
            p.id,
            p.label
        );
        if (!asset) throw RpcError.Domain('ResourceNotFound');
        return asset;
    }

    @RpcMethod(ASSET_RPC.method.Delete)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.deleteDevicesComponent)
    public async delete(
        params: unknown,
        sender: Caller
    ): Promise<AssetDeleteResult> {
        const p = validateOrThrow<AssetDeleteParams>(
            params,
            ASSET_DELETE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender, p);
        const outcome = await this.assetLibrary.delete(organizationId, p.id);
        if (outcome.kind === 'not_found') {
            throw RpcError.Domain('ResourceNotFound');
        }
        if (outcome.kind === 'in_use') {
            throw RpcError.Domain('ResourceConflict', {
                details: {references: outcome.references}
            });
        }
        return {deleted: true, id: outcome.id};
    }

    @RpcMethod(ASSET_RPC.method.MigrateImages)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.tenantAdmin)
    public async migrateImages(
        params: unknown,
        sender: Caller
    ): Promise<ImageMigrationResult> {
        validateOrThrow<AssetMigrateImagesParams>(
            params ?? {},
            ASSET_MIGRATE_IMAGES_PARAMS_SCHEMA
        );
        const actor = sender.getUser()?.username ?? 'unknown';
        return this.imageMigration.runImageMigration(actor);
    }
}

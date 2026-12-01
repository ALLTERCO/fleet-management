import {Injectable} from '@nestjs/common';

import {
    deleteAssetIfUnreferenced,
    listAssets,
    rowToDto,
    setAssetLabel
} from '../../../adapters/repositories/asset/assetRepository';
import {deleteAssetFromDisk} from './placesDashboardsAssetPaths.service';

import type {
    AssetListParams,
    AssetListResult,
    VisualAssetDto
} from '@contracts/asset';
import type {AssetReferenceCount} from '../../types/placesDashboardsAssetRepository.types';

type AssetDeletion =
    | {kind: 'not_found'}
    | {kind: 'in_use'; references: AssetReferenceCount}
    | {kind: 'deleted'; id: string};

/** The organization's visual assets: list, rename and delete. */
@Injectable()
export class AssetLibrary {
    /** One page of the organization's assets. */
    public list(
        organizationId: string,
        p: AssetListParams
    ): Promise<AssetListResult> {
        return listAssets({
            organizationId,
            limit: p.limit,
            cursor: p.cursor,
            search: p.search,
            context: p.context
        });
    }

    /** Gives an asset a new label; undefined when the organization has no such asset. */
    public async setLabel(
        organizationId: string,
        id: string,
        label: string | null
    ): Promise<VisualAssetDto | undefined> {
        const row = await setAssetLabel(organizationId, id, label);
        return row ? rowToDto(row) : undefined;
    }

    /** Deletes an asset no other record refers to, with its file. */
    public async delete(
        organizationId: string,
        id: string
    ): Promise<AssetDeletion> {
        const outcome = await deleteAssetIfUnreferenced(organizationId, id);
        if (outcome.kind === 'not_found') return {kind: 'not_found'};
        if (outcome.kind === 'in_use') {
            return {kind: 'in_use', references: outcome.references};
        }
        await deleteAssetFromDisk(outcome.row.file_path);
        return {kind: 'deleted', id: outcome.row.id};
    }
}

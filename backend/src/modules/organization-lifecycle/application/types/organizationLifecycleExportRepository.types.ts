import type {ORGANIZATION_EXPORT_DATASETS} from '../utils/organizationLifecycleExportRepository.util';
import type {OrganizationExportAssetSource} from './organizationLifecycleExport.types';

export type OrganizationExportDataset =
    (typeof ORGANIZATION_EXPORT_DATASETS)[number];

export interface OrganizationExportSnapshotInput {
    organizationId: string;
    actorUserId?: string;
    signal: AbortSignal;
    checkAuthority(): Promise<void>;
    consume(
        dataset: OrganizationExportDataset,
        lines: readonly string[]
    ): Promise<void>;
    consumeAssets?(
        assets: readonly OrganizationExportAssetSource[]
    ): Promise<void>;
    consumeEmailAsset?(
        asset: {id: string; sha256: string; size_bytes: number},
        chunks: AsyncIterable<Buffer>
    ): Promise<void>;
}

export interface OrganizationExportSnapshot {
    startedAt: string;
    snapshot: string;
    isolation: 'repeatable-read';
    timezone: 'UTC';
    datasets: Record<OrganizationExportDataset, number>;
}

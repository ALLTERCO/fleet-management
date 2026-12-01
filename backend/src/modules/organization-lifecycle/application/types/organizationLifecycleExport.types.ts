import type {Caller} from '@platform/rpc/Caller';

export interface OrganizationExportInput {
    sender: Caller;
    stagingParent: string;
    signal: AbortSignal;
    refreshSender(): Promise<Caller>;
}

export interface OrganizationExportAssetSource {
    id: string;
    file_path: string;
    sha256: string | null;
    size_bytes: number | null;
    kind?:
        | 'visual'
        | 'report'
        | 'floorplan'
        | 'background'
        | 'report-image'
        | 'profile';
}

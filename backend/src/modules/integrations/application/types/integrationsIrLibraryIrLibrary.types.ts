import {type IrLibrarySource} from '@contracts/irlibrary';

export interface EntryRow {
    id: number | string;
    organization_id: string;
    name: string;
    brand: string | null;
    device_type: string | null;
    protocol: string | null;
    payload: Record<string, unknown>;
    source: IrLibrarySource;
    source_detail: string | null;
    created_by: string | null;
    created_at: Date | string;
    updated_at: Date | string | null;
}

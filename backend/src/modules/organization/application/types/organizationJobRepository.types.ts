import type {JobAuthority} from '../../public/types/organization.types';

export interface CredentialPushRow {
    id: number;
    job_id: string;
    device_id: string;
    status: string;
    last_error: string | null;
}
export interface BackupUnitCounts {
    pending: number;
    failed: number;
}
export interface FirmwareQueuedUnit {
    id: number;
    job_id: string;
    tenant_id: string;
    logical_device_id: number;
    device_id: string;
    mode: 'channel' | 'url';
    target_summary: Record<string, unknown>;
    request: Record<string, unknown>;
    authority: JobAuthority;
    execution_id: string;
}
export interface FirmwareUnitCounts {
    pending: number;
    failed: number;
}
export interface CreatedFirmwareJob {
    jobId: string;
    created: boolean;
}
export interface JobControlContext {
    authority?: JobAuthority;
    deviceIds: string[];
}

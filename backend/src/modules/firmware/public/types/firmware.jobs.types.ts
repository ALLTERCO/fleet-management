import type {OperationJobKind} from '@contracts/job';
import type {JobAuthority} from '@modules/organization/public/types/organization.types';

/** Who a firmware job acts for: organization's job authority. */
export type FirmwareJobAuthority = JobAuthority;

export interface FirmwareQueuedUnit {
    id: number;
    job_id: string;
    tenant_id: string;
    logical_device_id: number;
    device_id: string;
    mode: 'channel' | 'url';
    target_summary: Record<string, unknown>;
    request: Record<string, unknown>;
    authority: FirmwareJobAuthority;
    execution_id: string;
}

export interface FirmwareJobUnitUpdate {
    jobId: string;
    kind: OperationJobKind;
    unitId: string;
    status: 'running' | 'done' | 'failed';
    deviceId?: string;
    phase?: string;
    progressPercent?: number;
    result?: unknown;
    error?: string;
}

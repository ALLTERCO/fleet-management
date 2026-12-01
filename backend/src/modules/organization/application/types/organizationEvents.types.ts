import type {OperationJobKind} from '@contracts/job';

export interface JobUnitUpdatedEvent {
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

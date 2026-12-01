import type {OperationRecord} from './aiAssistantOperationStore.types';

export type JobMethod =
    | 'backup.startdownloadjob'
    | 'backup.startrestorejob'
    | 'firmware.startupdatejob';

type JobKind = 'backup' | 'firmware';

export type RecoveryState =
    | 'running'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'unknown';

export interface JobRecoveryContext {
    type: 'job';
    method: string;
    params: Record<string, unknown>;
    domainIdempotencyKey: string;
    kind: JobKind;
    mode: string;
    deviceIds: string[];
    backupId?: string;
    backupName?: string;
    backupContents?: Record<string, boolean>;
    backupRestore?: Record<string, boolean>;
    firmwareChannel?: 'stable' | 'beta';
    firmwareAllowDowngrade?: boolean;
}

export interface FileTransferRecoveryContext {
    type: 'file_transfer';
    method: 'fileTransfer.Finalize';
    params: {uploadId: string};
    uploadId: string;
}

export type RecoveryContext = JobRecoveryContext | FileTransferRecoveryContext;

export interface OperationRecoveryAction {
    action: 'resume' | 'cancel' | 'wait';
    method: string;
    params: Record<string, unknown>;
    reason: string;
}

export interface OperationReconciliationResult {
    /** Names `evidence.artifact` when it holds text from outside Fleet. */
    untrusted?: {fields: string[]; notice: string};
    operationId: string;
    method: string;
    receiptStatus: OperationRecord['status'];
    adapter: string | null;
    supported: boolean;
    state: RecoveryState;
    reason: string;
    target: {kind: string; id?: string};
    evidence: Record<string, unknown>;
    actions: OperationRecoveryAction[];
}

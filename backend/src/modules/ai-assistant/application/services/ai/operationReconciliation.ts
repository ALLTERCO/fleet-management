import {McpError} from '../../types/aiAssistantMcp.error.js';
import {
    baseResult,
    contextMatchesOperation,
    isRecord,
    JOB_METHODS,
    safeBooleanMap,
    strings
} from '../../utils/aiAssistantOperationReconciliation.util';
import {
    jobBindingMatches,
    parseContext
} from '../../utils/aiAssistantOperationReconciliationAi.util';
import {
    readResult,
    reconciliationScope
} from '../../utils/aiAssistantOperationReconciliationAi2.util';

import type {OperationJobSnapshot} from '@contracts/job.js';
import type {OperateCaller} from '../../types/ai/types.js';
import type {OperationReconciliationRead} from '../../types/aiAssistantOperationReconciliation.types';
import type {
    FileTransferRecoveryContext,
    JobMethod,
    JobRecoveryContext,
    OperationReconciliationResult,
    OperationRecoveryAction,
    RecoveryState
} from '../../types/aiAssistantOperationReconciliationAi.types';
import type {
    OperationRecord,
    OperationRecoveryRegistration,
    OperationStore
} from '../../types/aiAssistantOperationStore.types';

function jobRecovery(
    normalizedMethod: JobMethod,
    params: Record<string, unknown>,
    operationId: string
): {
    registration: OperationRecoveryRegistration;
    effectiveParams: Record<string, unknown>;
} | null {
    const config = JOB_METHODS[normalizedMethod];
    const deviceIds = strings(
        normalizedMethod === 'backup.startrestorejob'
            ? [params.shellyID]
            : params.shellyIDs
    );
    if (!deviceIds) return null;
    const hasFirmwareUrl =
        typeof params.url === 'string' && params.url.length > 0;
    if (
        normalizedMethod === 'firmware.startupdatejob' &&
        (hasFirmwareUrl ||
            (params.channel !== 'stable' && params.channel !== 'beta'))
    ) {
        // URL payloads may contain signed credentials, so they are never stored.
        return null;
    }
    const suppliedKey = params.idempotencyKey;
    const domainIdempotencyKey =
        typeof suppliedKey === 'string' && suppliedKey.trim()
            ? suppliedKey
            : `mcp-${operationId}`;
    const backupContents = safeBooleanMap(params.contents);
    const backupRestore = safeBooleanMap(params.restore);
    const recoveryParams: Record<string, unknown> = {
        ...(normalizedMethod === 'backup.startdownloadjob'
            ? {
                  shellyIDs: params.shellyIDs,
                  ...(typeof params.name === 'string'
                      ? {name: params.name}
                      : {}),
                  ...(backupContents ? {contents: backupContents} : {})
              }
            : normalizedMethod === 'backup.startrestorejob'
              ? {
                    id: params.id,
                    shellyID: params.shellyID,
                    ...(backupRestore ? {restore: backupRestore} : {})
                }
              : {
                    shellyIDs: params.shellyIDs,
                    channel: params.channel,
                    ...(typeof params.targetBuildIdHint === 'string'
                        ? {targetBuildIdHint: params.targetBuildIdHint}
                        : {}),
                    ...(typeof params.allowDowngrade === 'boolean'
                        ? {allowDowngrade: params.allowDowngrade}
                        : {})
                }),
        idempotencyKey: domainIdempotencyKey
    };
    const effectiveParams: Record<string, unknown> = {
        ...params,
        idempotencyKey: domainIdempotencyKey
    };
    if (
        normalizedMethod === 'backup.startrestorejob' &&
        (typeof recoveryParams.id !== 'string' || !recoveryParams.id)
    ) {
        return null;
    }
    const context: JobRecoveryContext = {
        type: 'job',
        method: config.canonicalMethod,
        params: recoveryParams,
        domainIdempotencyKey,
        kind: config.kind,
        mode: config.mode,
        deviceIds,
        ...(normalizedMethod === 'backup.startrestorejob'
            ? {backupId: String(params.id)}
            : {}),
        ...(normalizedMethod === 'backup.startdownloadjob' &&
        typeof params.name === 'string'
            ? {backupName: params.name.trim()}
            : {}),
        ...(backupContents ? {backupContents} : {}),
        ...(backupRestore ? {backupRestore} : {}),
        ...(normalizedMethod === 'firmware.startupdatejob'
            ? {
                  firmwareChannel: params.channel as 'stable' | 'beta',
                  firmwareAllowDowngrade: params.allowDowngrade === true
              }
            : {})
    };
    return {
        registration: {adapter: config.adapter, context: {...context}},
        effectiveParams
    };
}

export function prepareOperationRecovery(input: {
    method: string;
    params: Record<string, unknown>;
    operationId: string;
}): {
    registration: OperationRecoveryRegistration;
    effectiveParams: Record<string, unknown>;
} | null {
    const normalizedMethod = input.method.trim().toLowerCase();
    if (normalizedMethod in JOB_METHODS) {
        return jobRecovery(
            normalizedMethod as JobMethod,
            input.params,
            input.operationId
        );
    }
    if (normalizedMethod === 'filetransfer.finalize') {
        if (
            typeof input.params.uploadId !== 'string' ||
            !input.params.uploadId
        ) {
            return null;
        }
        const params = {uploadId: input.params.uploadId};
        const context: FileTransferRecoveryContext = {
            type: 'file_transfer',
            method: 'fileTransfer.Finalize',
            params,
            uploadId: input.params.uploadId
        };
        return {
            registration: {
                adapter: 'file_transfer_finalize',
                context: {...context}
            },
            effectiveParams: params
        };
    }
    return null;
}

async function reconcileJob(input: {
    operation: OperationRecord;
    adapter: string;
    context: JobRecoveryContext;
    domainJobId: string | null;
    scope: ReturnType<typeof reconciliationScope> & {operationId: string};
    store: OperationStore;
    read: OperationReconciliationRead;
}): Promise<OperationReconciliationResult> {
    const jobId =
        input.domainJobId ?? (await input.store.findRecoveryJob?.(input.scope));
    if (!jobId) {
        const canResume = ['reserved', 'failed', 'outcome_unknown'].includes(
            input.operation.status
        );
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'unknown',
            reason: 'No domain job exists for the persisted idempotency key.',
            target: {kind: input.context.kind},
            evidence: {jobFound: false, bindingChecked: true},
            actions: canResume
                ? [
                      {
                          action: 'resume',
                          method: input.context.method,
                          params: input.context.params,
                          reason: 'The tenant job store has no matching job; governed execution with the same domain key cannot create a duplicate.'
                      }
                  ]
                : []
        });
    }
    const raw = readResult(
        await input.read({
            method: 'Job.Get',
            params: {jobId, kind: input.context.kind}
        }),
        'Job.Get'
    );
    if (!isRecord(raw)) {
        throw new McpError(
            'operation_unavailable',
            'Job.Get returned invalid reconciliation evidence'
        );
    }
    const job = raw as unknown as OperationJobSnapshot;
    if (!jobBindingMatches(job, input.context)) {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'unknown',
            reason: 'The discovered job does not match the persisted recovery target.',
            target: {kind: input.context.kind, id: jobId},
            evidence: {jobFound: true, bindingChecked: false}
        });
    }
    const evidence = {
        jobFound: true,
        bindingChecked: true,
        jobStatus: job.status,
        total: job.total,
        doneCount: job.doneCount,
        failCount: job.failCount,
        startedAt: job.startedAt,
        endedAt: job.endedAt
    };
    const control = job.control;
    if (control) {
        const capabilities = readResult(
            await input.read({
                method: 'Job.Capabilities',
                params: {jobId, kind: input.context.kind}
            }),
            'Job.Capabilities'
        );
        if (!isRecord(capabilities)) {
            throw new McpError(
                'operation_unavailable',
                'Invalid job control capabilities'
            );
        }
        const actions: OperationRecoveryAction[] = [];
        if (
            isRecord(capabilities.cancel) &&
            capabilities.cancel.supported === true
        ) {
            actions.push({
                action: 'cancel',
                method: 'Job.Cancel',
                params: {jobId, kind: input.context.kind},
                reason: 'Request cancellation of remaining undispatched work; already dispatched effects may continue.'
            });
        }
        if (
            isRecord(capabilities.resume) &&
            capabilities.resume.supported === true
        ) {
            actions.push({
                action: 'resume',
                method: 'Job.Resume',
                params: {jobId, kind: input.context.kind},
                reason: 'Resume only units known to have stopped before dispatch, with current authorization.'
            });
        }
        const inFlight =
            control.queuedCount +
                control.claimedCount +
                control.dispatchedCount >
            0;
        if (inFlight)
            actions.push({
                action: 'wait',
                method: 'Job.Get',
                params: {jobId, kind: input.context.kind},
                reason: 'Observe the authoritative job outcome.'
            });
        const state: RecoveryState =
            control.unresolvedCount > 0
                ? 'unknown'
                : inFlight
                  ? 'running'
                  : control.stoppedCount > 0
                    ? 'cancelled'
                    : job.status === 'done'
                      ? 'completed'
                      : job.status === 'failed'
                        ? 'failed'
                        : 'unknown';
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state,
            reason: 'Job control reports observed outcomes; cancellation does not undo completed or dispatched effects.',
            target: {kind: input.context.kind, id: jobId},
            evidence: {...evidence, control},
            actions
        });
    }
    if (job.status === 'done') {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'completed',
            reason: 'The authoritative domain job is complete.',
            target: {kind: input.context.kind, id: jobId},
            evidence
        });
    }
    if (job.status === 'failed') {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'failed',
            reason: 'The authoritative domain job failed.',
            target: {kind: input.context.kind, id: jobId},
            evidence
        });
    }
    if (job.total === 0) {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'unknown',
            reason: 'The domain job exists without queued units; replay cannot safely repair partial dispatch.',
            target: {kind: input.context.kind, id: jobId},
            evidence
        });
    }
    return baseResult(input.operation, {
        adapter: input.adapter,
        supported: true,
        state: 'running',
        reason: 'The authoritative domain job is queued or running.',
        target: {kind: input.context.kind, id: jobId},
        evidence,
        actions: [
            {
                action: 'wait',
                method: 'Job.Get',
                params: {jobId, kind: input.context.kind},
                reason: 'Poll the same tenant-scoped job for a terminal state.'
            }
        ]
    });
}

async function reconcileFileTransfer(input: {
    operation: OperationRecord;
    adapter: string;
    context: FileTransferRecoveryContext;
    read: OperationReconciliationRead;
}): Promise<OperationReconciliationResult> {
    const raw = readResult(
        await input.read({
            method: 'fileTransfer.Get',
            params: input.context.params
        }),
        'fileTransfer.Get'
    );
    if (!isRecord(raw) || raw.uploadId !== input.context.uploadId) {
        throw new McpError(
            'operation_unavailable',
            'fileTransfer.Get returned invalid reconciliation evidence'
        );
    }
    const status = raw.status;
    const evidence = {
        status,
        nextOffset: raw.nextOffset,
        sizeBytes: raw.sizeBytes,
        sha256: raw.sha256,
        ...(status === 'finalized' && isRecord(raw.result)
            ? {artifact: raw.result}
            : {})
    };
    if (status === 'finalized') {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'completed',
            reason: 'The upload is finalized and its artifact result is authoritative.',
            target: {kind: 'file_transfer', id: input.context.uploadId},
            evidence
        });
    }
    if (status === 'cancelled') {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'cancelled',
            reason: 'The upload is authoritatively cancelled.',
            target: {kind: 'file_transfer', id: input.context.uploadId},
            evidence
        });
    }
    if (status !== 'open') {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'unknown',
            reason: 'The upload is finalizing or already has an unknown outcome; retry and cancellation are unsafe.',
            target: {kind: 'file_transfer', id: input.context.uploadId},
            evidence
        });
    }
    if (input.operation.status === 'running') {
        return baseResult(input.operation, {
            adapter: input.adapter,
            supported: true,
            state: 'running',
            reason: 'The receipt executor is still active; no competing action is safe.',
            target: {kind: 'file_transfer', id: input.context.uploadId},
            evidence
        });
    }
    return baseResult(input.operation, {
        adapter: input.adapter,
        supported: true,
        state: 'unknown',
        reason: 'The upload remains open and the original receipt is inactive.',
        target: {kind: 'file_transfer', id: input.context.uploadId},
        evidence,
        actions: [
            {
                action: 'resume',
                method: 'fileTransfer.Finalize',
                params: input.context.params,
                reason: 'Finalize rechecks the owner, upload completeness, checksum, and atomic finalization claim.'
            },
            {
                action: 'cancel',
                method: 'fileTransfer.Cancel',
                params: input.context.params,
                reason: 'Cancel rechecks the owner and refuses a claimed or non-open upload.'
            }
        ]
    });
}

export function createOperationReconciliation(deps: {
    store: OperationStore;
    read: OperationReconciliationRead;
}) {
    return async function reconcile(input: {
        caller: OperateCaller;
        operationId: string;
    }): Promise<OperationReconciliationResult> {
        const scope = {
            ...reconciliationScope(input.caller),
            operationId: input.operationId
        };
        const operation = await deps.store.get(scope);
        if (!operation) {
            throw new McpError(
                'operation_unavailable',
                'Operation receipt is unavailable'
            );
        }
        if (!deps.store.getRecovery) {
            return baseResult(operation, {
                adapter: null,
                supported: false,
                state: 'unknown',
                reason: 'Recovery metadata storage is unavailable.',
                target: {kind: 'operation'},
                evidence: {registered: false}
            });
        }
        const recovery = await deps.store.getRecovery(scope);
        if (!recovery) {
            return baseResult(operation, {
                adapter: null,
                supported: false,
                state: 'unknown',
                reason: 'This operation has no target-aware recovery adapter.',
                target: {kind: 'operation'},
                evidence: {registered: false}
            });
        }
        const context = parseContext(recovery.context);
        if (
            !context ||
            !contextMatchesOperation(context, operation, recovery.adapter)
        ) {
            return baseResult(operation, {
                adapter: recovery.adapter,
                supported: false,
                state: 'unknown',
                reason: 'Persisted recovery metadata is invalid.',
                target: {kind: 'operation'},
                evidence: {registered: true, valid: false}
            });
        }
        if (context.type === 'file_transfer') {
            return reconcileFileTransfer({
                operation,
                adapter: recovery.adapter,
                context,
                read: deps.read
            });
        }
        if (!recovery.domainJobId && !deps.store.findRecoveryJob) {
            return baseResult(operation, {
                adapter: recovery.adapter,
                supported: false,
                state: 'unknown',
                reason: 'Domain job lookup is unavailable.',
                target: {kind: context.kind},
                evidence: {registered: true}
            });
        }
        return reconcileJob({
            operation,
            adapter: recovery.adapter,
            context,
            domainJobId: recovery.domainJobId,
            scope,
            store: deps.store,
            read: deps.read
        });
    };
}

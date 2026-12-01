import {
    hasOnlyKeys,
    isRecord,
    persistedParamsMatchTarget,
    RECOVERY_ACTION_SCHEMA,
    sameEnabledBooleans,
    sameStrings,
    strings
} from './aiAssistantOperationReconciliation.util';

import type {JsonSchema} from '@contracts/_schema.js';
import type {OperationJobSnapshot} from '@contracts/job.js';
import type {
    FileTransferRecoveryContext,
    JobRecoveryContext,
    RecoveryContext
} from '../types/aiAssistantOperationReconciliationAi.types';

export const OPERATION_RECONCILIATION_OUTPUT_SCHEMA: JsonSchema = {
    type: 'object',
    required: [
        'operationId',
        'method',
        'receiptStatus',
        'adapter',
        'supported',
        'state',
        'reason',
        'target',
        'evidence',
        'actions'
    ],
    additionalProperties: false,
    properties: {
        untrusted: {
            type: 'object',
            properties: {
                fields: {type: 'array', items: {type: 'string'}},
                notice: {type: 'string'}
            },
            required: ['fields', 'notice']
        },
        operationId: {type: 'string', format: 'uuid'},
        method: {type: 'string'},
        receiptStatus: {
            type: 'string',
            enum: [
                'reserved',
                'running',
                'succeeded',
                'failed',
                'outcome_unknown'
            ]
        },
        adapter: {type: ['string', 'null']},
        supported: {type: 'boolean'},
        state: {
            type: 'string',
            enum: ['running', 'completed', 'failed', 'cancelled', 'unknown']
        },
        reason: {type: 'string'},
        target: {
            type: 'object',
            required: ['kind'],
            additionalProperties: false,
            properties: {
                kind: {type: 'string'},
                id: {type: 'string'}
            }
        },
        evidence: {type: 'object', additionalProperties: true},
        actions: {type: 'array', items: RECOVERY_ACTION_SCHEMA}
    }
};

function validPersistedJobParams(value: Record<string, unknown>): boolean {
    if (
        typeof value.method !== 'string' ||
        typeof value.domainIdempotencyKey !== 'string' ||
        !isRecord(value.params) ||
        value.params.idempotencyKey !== value.domainIdempotencyKey
    ) {
        return false;
    }
    const params = value.params;
    const method = value.method.toLowerCase();
    if (method === 'backup.startdownloadjob') {
        return (
            hasOnlyKeys(params, [
                'shellyIDs',
                'name',
                'contents',
                'idempotencyKey'
            ]) && Boolean(strings(params.shellyIDs))
        );
    }
    if (method === 'backup.startrestorejob') {
        return (
            hasOnlyKeys(params, [
                'id',
                'shellyID',
                'restore',
                'idempotencyKey'
            ]) &&
            typeof params.id === 'string' &&
            typeof params.shellyID === 'string'
        );
    }
    if (method === 'firmware.startupdatejob') {
        return (
            hasOnlyKeys(params, [
                'shellyIDs',
                'channel',
                'targetBuildIdHint',
                'allowDowngrade',
                'idempotencyKey'
            ]) &&
            Boolean(strings(params.shellyIDs)) &&
            (params.channel === 'stable' || params.channel === 'beta')
        );
    }
    return false;
}

export function parseContext(
    value: Record<string, unknown>
): RecoveryContext | null {
    if (value.type === 'file_transfer') {
        const params = value.params;
        if (
            value.method === 'fileTransfer.Finalize' &&
            typeof value.uploadId === 'string' &&
            isRecord(params) &&
            params.uploadId === value.uploadId &&
            hasOnlyKeys(params, ['uploadId'])
        ) {
            return value as unknown as FileTransferRecoveryContext;
        }
        return null;
    }
    if (
        value.type !== 'job' ||
        typeof value.method !== 'string' ||
        typeof value.domainIdempotencyKey !== 'string' ||
        (value.kind !== 'backup' && value.kind !== 'firmware') ||
        typeof value.mode !== 'string' ||
        !strings(value.deviceIds) ||
        !isRecord(value.params) ||
        !validPersistedJobParams(value) ||
        !persistedParamsMatchTarget(value)
    ) {
        return null;
    }
    return value as unknown as JobRecoveryContext;
}

export function jobBindingMatches(
    job: OperationJobSnapshot,
    context: JobRecoveryContext
): boolean {
    if (job.kind !== context.kind) return false;
    const metadata = job.metadata;
    const target = isRecord(metadata.targetSummary)
        ? metadata.targetSummary
        : null;
    if (metadata.mode !== context.mode || !target) return false;
    if (!sameStrings(target.deviceIds, context.deviceIds)) return false;
    if (
        context.backupId !== undefined &&
        target.backupId !== context.backupId
    ) {
        return false;
    }
    if (context.kind === 'backup' && target.name !== context.backupName) {
        return false;
    }
    if (
        context.kind === 'backup' &&
        (context.backupContents === undefined
            ? target.contents !== undefined
            : !sameEnabledBooleans(target.contents, context.backupContents))
    ) {
        return false;
    }
    if (
        context.kind === 'backup' &&
        (context.backupRestore === undefined
            ? target.restore !== undefined
            : !sameEnabledBooleans(target.restore ?? {}, context.backupRestore))
    ) {
        return false;
    }
    if (context.firmwareChannel !== undefined) {
        const request = isRecord(target.request) ? target.request : null;
        if (
            request?.type !== 'channel' ||
            request.value !== context.firmwareChannel ||
            request.allowDowngrade !== context.firmwareAllowDowngrade
        ) {
            return false;
        }
    }
    return true;
}

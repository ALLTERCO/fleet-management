import type {JsonSchema} from '@contracts/_schema.js';
import type {
    JobMethod,
    OperationReconciliationResult,
    OperationRecoveryAction,
    RecoveryContext,
    RecoveryState
} from '../types/aiAssistantOperationReconciliationAi.types';
import type {OperationRecord} from '../types/aiAssistantOperationStore.types';

export const JOB_METHODS = {
    'backup.startdownloadjob': {
        adapter: 'backup_job',
        canonicalMethod: 'Backup.StartDownloadJob',
        kind: 'backup',
        mode: 'create'
    },
    'backup.startrestorejob': {
        adapter: 'backup_job',
        canonicalMethod: 'Backup.StartRestoreJob',
        kind: 'backup',
        mode: 'restore'
    },
    'firmware.startupdatejob': {
        adapter: 'firmware_job',
        canonicalMethod: 'Firmware.StartUpdateJob',
        kind: 'firmware',
        mode: 'channel'
    }
} as const satisfies Record<JobMethod, unknown>;

export const OPERATION_RECONCILIATION_INPUT_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['operationId'],
    additionalProperties: false,
    properties: {
        operationId: {type: 'string', format: 'uuid'}
    }
};

export const RECOVERY_ACTION_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['action', 'method', 'params', 'reason'],
    additionalProperties: false,
    properties: {
        action: {type: 'string', enum: ['resume', 'cancel', 'wait']},
        method: {type: 'string'},
        params: {type: 'object', additionalProperties: true},
        reason: {type: 'string'}
    }
};

export function strings(value: unknown): string[] | null {
    if (!Array.isArray(value) || value.length === 0) return null;
    const items = value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean);
    return items.length === value.length ? [...new Set(items)] : null;
}

export function safeBooleanMap(
    value: unknown
): Record<string, boolean> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }
    const entries = Object.entries(value);
    if (entries.some(([, item]) => typeof item !== 'boolean')) return undefined;
    return Object.fromEntries(entries) as Record<string, boolean>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function hasOnlyKeys(
    value: Record<string, unknown>,
    allowed: readonly string[]
): boolean {
    return Object.keys(value).every((key) => allowed.includes(key));
}

export function persistedParamsMatchTarget(
    value: Record<string, unknown>
): boolean {
    const params = value.params as Record<string, unknown>;
    const deviceIds = strings(value.deviceIds);
    if (!deviceIds) return false;
    const method = String(value.method).toLowerCase();
    if (method === 'backup.startrestorejob') {
        if (
            !sameStrings([params.shellyID], deviceIds) ||
            value.backupId !== params.id
        ) {
            return false;
        }
        const restore = safeBooleanMap(params.restore);
        return restore
            ? isRecord(value.backupRestore) &&
                  sameEnabledBooleans(value.backupRestore, restore)
            : value.backupRestore === undefined;
    }
    if (!sameStrings(params.shellyIDs, deviceIds)) return false;
    if (method === 'backup.startdownloadjob') {
        if (
            typeof params.name === 'string' &&
            value.backupName !== params.name.trim()
        ) {
            return false;
        }
        const contents = safeBooleanMap(params.contents);
        return contents
            ? isRecord(value.backupContents) &&
                  sameEnabledBooleans(value.backupContents, contents)
            : value.backupContents === undefined;
    }
    return (
        value.firmwareChannel === params.channel &&
        value.firmwareAllowDowngrade === (params.allowDowngrade === true)
    );
}

export function contextMatchesOperation(
    context: RecoveryContext,
    operation: OperationRecord,
    adapter: string
): boolean {
    if (context.method.toLowerCase() !== operation.method.toLowerCase()) {
        return false;
    }
    if (context.type === 'file_transfer') {
        return adapter === 'file_transfer_finalize';
    }
    const config = JOB_METHODS[context.method.toLowerCase() as JobMethod];
    return Boolean(
        config &&
            config.adapter === adapter &&
            config.kind === context.kind &&
            config.mode === context.mode
    );
}

export function baseResult(
    operation: OperationRecord,
    details: {
        adapter: string | null;
        supported: boolean;
        state: RecoveryState;
        reason: string;
        target: {kind: string; id?: string};
        evidence: Record<string, unknown>;
        actions?: OperationRecoveryAction[];
    }
): OperationReconciliationResult {
    const {
        adapter,
        supported,
        state,
        reason,
        target,
        evidence,
        actions = []
    } = details;
    return {
        operationId: operation.id,
        method: operation.method,
        receiptStatus: operation.status,
        adapter,
        supported,
        state,
        reason,
        target,
        evidence,
        actions
    };
}

export function sameStrings(left: unknown, right: readonly string[]): boolean {
    const actual = strings(left);
    if (!actual || actual.length !== right.length) return false;
    const a = [...actual].sort();
    const b = [...right].sort();
    return a.every((item, index) => item === b[index]);
}

function enabledBooleanKeys(value: unknown): string[] | null {
    if (!isRecord(value)) return null;
    const entries = Object.entries(value);
    if (entries.some(([, item]) => typeof item !== 'boolean')) return null;
    return entries
        .filter(([, item]) => item === true)
        .map(([key]) => key)
        .sort();
}

export function sameEnabledBooleans(
    actual: unknown,
    expected: Record<string, boolean>
): boolean {
    const actualKeys = enabledBooleanKeys(actual);
    const expectedKeys = enabledBooleanKeys(expected);
    return Boolean(
        actualKeys &&
            expectedKeys &&
            actualKeys.length === expectedKeys.length &&
            actualKeys.every((key, index) => key === expectedKeys[index])
    );
}

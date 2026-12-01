// Pure transform; kept config-free so tests skip the config barrel.

import {scrubSensitiveValues} from '@platform/shared/utils/paramRedaction';
import {sanitizeErrorMessageForPersistence} from '@platform/shared/utils/sanitizeErrorMessage';

import type {
    AuditBatchRow,
    AuditLogEntry
} from '../../public/types/audit.types';

export {
    REDACTED_PLACEHOLDER,
    scrubSensitiveValues
} from '@platform/shared/utils/paramRedaction';

/** Params key carrying the Node-RED flow and node behind a call. */
export const AUTOMATION_SOURCE_PARAM = '_automationSource';

// Scrub first (so secrets never persist), then length-cap.
// Returns input/scrubbed object or a small marker — always an object.
export function truncateForJsonb(
    obj: unknown,
    options: {maxChars: number; method?: string}
): unknown {
    const scrubbed = scrubSensitiveValues(obj, options.method);
    const json = JSON.stringify(scrubbed);
    if (json.length <= options.maxChars) return scrubbed;
    return {
        _truncated: true,
        _originalLength: json.length,
        ...automationSourceOf(scrubbed)
    };
}

// The source is small and is the only way to tell flows apart; keep it.
function automationSourceOf(params: unknown): Record<string, unknown> {
    // Same result as a plain key read: primitives and objects without the key give {}.
    if (
        (typeof params !== 'object' && typeof params !== 'function') ||
        params === null ||
        !(AUTOMATION_SOURCE_PARAM in params)
    )
        return {};
    const source = params[AUTOMATION_SOURCE_PARAM];
    return source === undefined ? {} : {[AUTOMATION_SOURCE_PARAM]: source};
}

export function entryToBatchRow(
    entry: AuditLogEntry,
    paramsMaxChars = 10_000,
    errorMessageMaxChars = 2048
): AuditBatchRow {
    return {
        ts: entry.ts || null,
        event_type: entry.eventType,
        username: entry.username || null,
        actor_user_id: entry.actorUserId || null,
        provider_support: entry.providerSupport === true,
        shelly_id: entry.shellyId || null,
        shelly_ids:
            entry.shellyIds && entry.shellyIds.length > 0
                ? entry.shellyIds
                : null,
        device_id: entry.deviceId ?? null,
        device_ids:
            entry.deviceIds && entry.deviceIds.length > 0
                ? entry.deviceIds
                : null,
        method: entry.method || null,
        params: entry.params
            ? truncateForJsonb(entry.params, {
                  maxChars: paramsMaxChars,
                  method: entry.method
              })
            : null,
        success: entry.success ?? true,
        error_message: sanitizeErrorMessageForPersistence(
            entry.errorMessage,
            errorMessageMaxChars
        ),
        ip_address: entry.ipAddress || null,
        organization_id: entry.organizationId || null,
        agent_key_id: entry.agentKeyId || null,
        correlation_id: entry.correlationId || null
    };
}

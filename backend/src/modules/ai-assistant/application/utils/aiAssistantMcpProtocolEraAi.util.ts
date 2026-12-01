import {
    CACHE_HINTS,
    isPlainObject,
    META_SERVER_INFO
} from './aiAssistantMcpProtocolEra.util';

import type {ProtocolEra} from '../types/aiAssistantMcpProtocolEra.types';

// Methods only one era defines; every other method both eras share.
const SESSION_ONLY_METHODS = new Set([
    'initialize',
    'ping',
    'logging/setLevel',
    'resources/subscribe',
    'resources/unsubscribe'
]);

const STATELESS_ONLY_METHODS = new Set([
    'server/discover',
    'subscriptions/listen',
    // The Tasks extension is defined for 2026-07-28 only.
    'tasks/get',
    'tasks/update',
    'tasks/cancel'
]);

/** Whether a method exists in the era the request speaks. */
export function eraOffers(era: ProtocolEra, method: string): boolean {
    return era === 'session'
        ? !STATELESS_ONLY_METHODS.has(method)
        : !SESSION_ONLY_METHODS.has(method);
}

// Results that are not the answer yet: a question (MRTR) or a task handle.
const DEFERRED_RESULT_TYPES = new Set(['input_required', 'task']);

/** Stamps a result per 2026-07-28; live marks a read whose content changes per call */
export function statelessResult(
    shape: {method: string; live: boolean; server: Record<string, unknown>},
    result: Record<string, unknown>
): Record<string, unknown> {
    const kind = DEFERRED_RESULT_TYPES.has(String(result.resultType))
        ? String(result.resultType)
        : 'complete';
    const hint =
        kind === 'complete'
            ? CACHE_HINTS[shape.method]?.(shape.live)
            : undefined;
    return {
        ...result,
        resultType: kind,
        ...hint,
        _meta: {
            ...(isPlainObject(result._meta) ? result._meta : {}),
            [META_SERVER_INFO]: shape.server
        }
    };
}

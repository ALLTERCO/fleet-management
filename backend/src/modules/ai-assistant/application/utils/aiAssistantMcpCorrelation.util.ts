import type {TraceContext} from '../types/aiAssistantMcpCorrelation.types';

const VERSION_00_LENGTH = 55;

const TRACEPARENT_PREFIX =
    /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})/;

const ALL_ZERO = /^0+$/;

// W3C list-member key (simple or tenant@system) and value.
const TRACESTATE_MEMBER =
    /^(?:[a-z][a-z0-9_\-*/]{0,255}|[a-z0-9][a-z0-9_\-*/]{0,240}@[a-z][a-z0-9_\-*/]{0,13})=[\x20-\x2b\x2d-\x3c\x3e-\x7e]{0,255}[\x21-\x2b\x2d-\x3c\x3e-\x7e]$/;

const MAX_TRACESTATE_MEMBERS = 32;

// The length every participant must be able to pass on (W3C section 3.3.1.5).
const MAX_TRACESTATE_LENGTH = 512;

/** W3C traceparent per section 3.2, else undefined: an invalid one starts no trace */
function readTraceparent(
    value: unknown
): Omit<TraceContext, 'tracestate'> | undefined {
    if (typeof value !== 'string') return undefined;
    const match = TRACEPARENT_PREFIX.exec(value);
    if (!match) return undefined;
    const [, version, traceId, parentId, flags] = match;
    if (version === 'ff') return undefined;
    if (version === '00' && value.length !== VERSION_00_LENGTH)
        return undefined;
    if (value.length > VERSION_00_LENGTH && value[VERSION_00_LENGTH] !== '-')
        return undefined;
    if (ALL_ZERO.test(traceId) || ALL_ZERO.test(parentId)) return undefined;
    return {traceId, parentId, flags};
}

// A tracestate per section 3.3; one that breaks the format is dropped alone.
function readTracestate(value: unknown): string | undefined {
    if (typeof value !== 'string' || value.length > MAX_TRACESTATE_LENGTH)
        return undefined;
    const members = value
        .split(',')
        .map((member) => member.trim())
        .filter(Boolean);
    const keys = new Set(members.map((member) => member.split('=')[0]));
    if (
        members.length === 0 ||
        members.length > MAX_TRACESTATE_MEMBERS ||
        keys.size !== members.length ||
        !members.every((member) => TRACESTATE_MEMBER.test(member))
    )
        return undefined;
    return members.join(',');
}

/** The trace context a request carries, from its `_meta` or HTTP headers. */
export function readTraceContext(carrier: {
    traceparent?: unknown;
    tracestate?: unknown;
}): TraceContext | undefined {
    const parent = readTraceparent(carrier.traceparent);
    if (!parent) return undefined;
    const tracestate = readTracestate(carrier.tracestate);
    return tracestate ? {...parent, tracestate} : parent;
}

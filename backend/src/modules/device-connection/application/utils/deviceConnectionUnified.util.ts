import type {
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {WaitingRoomListParams} from '@contracts/waitingroom';
import type {
    ParsedWaitingRoomEntryId,
    UnifiedWaitingRoomEntry,
    UnifiedWaitingRoomQuery
} from '../types/deviceConnectionUnified.types';

export const DEVICE_INGRESS_KEY_PREFIX = 'deviceIngress:';

const DEFAULT_LIST_LIMIT = 100;

export const MAX_LIST_LIMIT = 500;

export function parseWaitingRoomEntryId(
    entryId: string
): ParsedWaitingRoomEntryId {
    if (entryId.startsWith(DEVICE_INGRESS_KEY_PREFIX)) {
        return {
            source: 'device_ingress',
            id: entryId.slice(DEVICE_INGRESS_KEY_PREFIX.length)
        };
    }
    return {source: 'legacy', id: entryId};
}

export function normalizeQuery(
    query: UnifiedWaitingRoomQuery
): Required<Pick<WaitingRoomListParams, 'limit' | 'offset'>> &
    Omit<UnifiedWaitingRoomQuery, 'limit' | 'offset'> {
    return {
        ...query,
        limit: Math.min(query.limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT),
        offset: query.offset ?? 0
    };
}

export function isoTimestampMs(value: string): number {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

export function entryMatches(
    item: UnifiedWaitingRoomEntry,
    query: ReturnType<typeof normalizeQuery>
): boolean {
    return (
        matchesSource(item, query.source) &&
        matchesTransport(item, query.observedTransport) &&
        matchesSecurityModel(item, query.securityModel) &&
        matchesRisk(item, query.riskLevel)
    );
}

function matchesSource(
    item: UnifiedWaitingRoomEntry,
    source: WaitingRoomListParams['source']
): boolean {
    return !source || item.source === source;
}

function matchesTransport(
    item: UnifiedWaitingRoomEntry,
    transport: DeviceIngressTransport | undefined
): boolean {
    return !transport || item.observedTransport === transport;
}

function matchesSecurityModel(
    item: UnifiedWaitingRoomEntry,
    securityModel: DeviceIngressSecurityModel | undefined
): boolean {
    return !securityModel || item.securityModel === securityModel;
}

function matchesRisk(
    item: UnifiedWaitingRoomEntry,
    riskLevel: DeviceIngressRiskLevel | undefined
): boolean {
    return !riskLevel || item.riskLevel === riskLevel;
}

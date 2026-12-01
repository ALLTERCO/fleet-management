import type {WaitingRoomListParams} from '@contracts/waitingroom';

export interface UnifiedWaitingRoomQuery extends WaitingRoomListParams {
    organizationId: string;
}

type UnifiedWaitingRoomSource = 'legacy' | 'device_ingress';

export interface UnifiedWaitingRoomEntry extends Record<string, unknown> {
    source: UnifiedWaitingRoomSource;
    waitingRoomKind: UnifiedWaitingRoomSource;
    entryId: string;
    shellyID: string;
    status: unknown;
    sortTime: number;
}

export interface ParsedWaitingRoomEntryId {
    source: UnifiedWaitingRoomSource;
    id: string;
}

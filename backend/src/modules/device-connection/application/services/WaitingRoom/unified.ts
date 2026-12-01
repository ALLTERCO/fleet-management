import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';

import {
    getWaitingRoom,
    listWaitingRoom
} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {
    DEVICE_INGRESS_KEY_PREFIX,
    entryMatches,
    isoTimestampMs,
    MAX_LIST_LIMIT,
    normalizeQuery,
    parseWaitingRoomEntryId
} from '../../utils/deviceConnectionUnified.util';
import {statusFromSafeDetail} from '../deviceIngress/waitingRoomSafeDetail';
import {WaitingRoom} from '.';
import {gatelessDeviceOrg, operatorOwnsGatelessOrg} from './defaultOrg';
import {listPending} from './redisWaitingStore';
import {withResolvedDeviceModel} from './sanitize';

import type {
    DeviceIngressRiskLevel,
    DeviceIngressSecurityModel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {WaitingRoomListParams} from '@contracts/waitingroom';
import type {WaitingEntry} from '@platform/redis/ports';
import type {
    UnifiedWaitingRoomEntry,
    UnifiedWaitingRoomQuery
} from '../../types/deviceConnectionUnified.types';
import type {DeviceIngressWaitingRoomEntry} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';

interface UnifiedWaitingRoomList {
    items: UnifiedWaitingRoomEntry[];
    total: number;
    limit: number;
    offset: number;
}

/** What Unified offers its takers. */
interface UnifiedContract
    extends Pick<
        Unified,
        | 'listUnifiedWaitingRoom'
        | 'listAllOpenWaitingRoom'
        | 'listAllOpenExternalIds'
        | 'getUnifiedWaitingRoomEntry'
    > {}

@Injectable()
export class Unified implements UnifiedContract {
    public constructor(private readonly waitingRoom: WaitingRoom) {}

    async listUnifiedWaitingRoom(
        query: UnifiedWaitingRoomQuery
    ): Promise<UnifiedWaitingRoomList> {
        const normalized = normalizeQuery(query);
        const items = await this.matchingItems(normalized);
        const paged = items.slice(
            normalized.offset,
            normalized.offset + normalized.limit
        );
        return {
            items: paged,
            total: items.length,
            limit: normalized.limit,
            offset: normalized.offset
        };
    }

    // Every open pending entry, unpaged — for accept-all and the full list view.
    async listAllOpenWaitingRoom(
        organizationId: string
    ): Promise<UnifiedWaitingRoomEntry[]> {
        return this.matchingItems(
            normalizeQuery({organizationId, state: 'open'})
        );
    }

    async listAllOpenExternalIds(organizationId: string): Promise<string[]> {
        const items = await this.listAllOpenWaitingRoom(organizationId);
        return items.map((item) => item.shellyID);
    }

    async getUnifiedWaitingRoomEntry(
        query: UnifiedWaitingRoomQuery & {entryId: string}
    ): Promise<UnifiedWaitingRoomEntry | null> {
        const parsed = parseWaitingRoomEntryId(query.entryId);
        if (parsed.source === 'device_ingress') {
            return Unified.getIngressEntry(query.organizationId, parsed.id);
        }
        return this.getLegacyEntry(query.organizationId, parsed.id);
    }

    private async matchingItems(
        query: ReturnType<typeof normalizeQuery>
    ): Promise<UnifiedWaitingRoomEntry[]> {
        const [legacy, ingress] = await Promise.all([
            this.legacyEntries(query),
            Unified.ingressEntries(query)
        ]);
        return [...legacy, ...ingress]
            .filter((item) => entryMatches(item, query))
            .sort((a, b) => b.sortTime - a.sortTime);
    }

    // Only the DB denied list comes from here; open devices come from Redis
    private async legacyEntries(
        query: ReturnType<typeof normalizeQuery>
    ): Promise<UnifiedWaitingRoomEntry[]> {
        if (query.source === 'device_ingress') return [];
        if (query.state !== undefined && query.state !== 'rejected') return [];
        const dict = await this.waitingRoom.getDenied(query.organizationId);
        return Object.values(dict).map(Unified.legacyWaitingRoomItem);
    }

    // A bare shellyID classifies as the old kind but open entries are in Redis; check it first
    private async getLegacyEntry(
        organizationId: string,
        shellyId: string
    ): Promise<UnifiedWaitingRoomEntry | null> {
        const openMatch = await Unified.findOpenStoreEntry(
            organizationId,
            shellyId
        );
        if (openMatch) return Unified.storeWaitingRoomItem(openMatch);
        const denied = await this.waitingRoom.getDenied(organizationId);
        return denied[shellyId]
            ? Unified.legacyWaitingRoomItem(denied[shellyId])
            : null;
    }

    private static async ingressEntries(
        query: ReturnType<typeof normalizeQuery>
    ): Promise<UnifiedWaitingRoomEntry[]> {
        if (query.source === 'legacy') return [];
        // Open: Redis (sole source). Other states: DB history.
        if (query.state === 'open')
            return Unified.openStoreEntries(query.organizationId);
        const page = await listWaitingRoom({
            organizationId: query.organizationId,
            state: query.state,
            observedTransport: query.observedTransport,
            securityModel: query.securityModel,
            riskLevel: query.riskLevel,
            limit: Unified.ingressFetchLimit(),
            offset: 0
        });
        const history = page.items.map(Unified.ingressWaitingRoomItem);
        if (query.state === undefined) {
            const open = await Unified.openStoreEntries(query.organizationId);
            return [...open, ...history];
        }
        return history;
    }

    private static async openStoreEntries(
        organizationId: string
    ): Promise<UnifiedWaitingRoomEntry[]> {
        const entries = await listPending(organizationId);
        const legacy = await Unified.legacyDefaultOrgEntries(organizationId);
        return [...entries, ...legacy].map(Unified.storeWaitingRoomItem);
    }

    // Surface default-org entries to every operator
    private static async legacyDefaultOrgEntries(
        operatorOrganizationId: string
    ): Promise<WaitingEntry[]> {
        const defaultOrg = gatelessDeviceOrg();
        if (!defaultOrg || operatorOwnsGatelessOrg(operatorOrganizationId)) {
            return [];
        }
        const entries = await listPending(defaultOrg);
        return entries.filter((entry) => entry.authMethod === 'none');
    }

    private static async getIngressEntry(
        organizationId: string,
        waitingRoomId: string
    ): Promise<UnifiedWaitingRoomEntry | null> {
        const row = await getWaitingRoom({
            organizationId,
            waitingRoomId
        });
        return row ? Unified.ingressWaitingRoomItem(row) : null;
    }

    private static async findOpenStoreEntry(
        organizationId: string,
        shellyId: string
    ): Promise<WaitingEntry | undefined> {
        const own = await listPending(organizationId);
        const match = own.find((entry) => entry.shellyID === shellyId);
        if (match) return match;
        const defaultOrg =
            await Unified.legacyDefaultOrgEntries(organizationId);
        return defaultOrg.find((entry) => entry.shellyID === shellyId);
    }

    private static legacyWaitingRoomItem(item: {
        shellyID: string;
        status: unknown;
        addedAt?: number;
        touchedAt?: number;
    }): UnifiedWaitingRoomEntry {
        return {
            ...item,
            source: 'legacy',
            waitingRoomKind: 'legacy',
            entryId: item.shellyID,
            shellyID: item.shellyID,
            status: withResolvedDeviceModel(item.shellyID, item.status),
            sortTime: item.touchedAt ?? item.addedAt ?? 0
        };
    }

    private static ingressWaitingRoomItem(
        item: DeviceIngressWaitingRoomEntry
    ): UnifiedWaitingRoomEntry {
        const firstSeenMs = isoTimestampMs(item.firstSeenAt);
        const lastSeenMs = isoTimestampMs(item.lastSeenAt);
        return {
            source: 'device_ingress',
            waitingRoomKind: 'device_ingress',
            entryId: `${DEVICE_INGRESS_KEY_PREFIX}${item.id}`,
            waitingRoomId: item.id,
            shellyID: item.reportedExternalId,
            state: item.state,
            status: withResolvedDeviceModel(
                item.reportedExternalId,
                statusFromSafeDetail(item.safeDetail)
            ),
            organizationId: item.organizationId,
            observedTransport: item.observedTransport,
            securityModel: item.securityModel,
            riskLevel: item.riskLevel,
            profileId: item.profileId,
            trustedCa: item.trustedCa,
            firstSeenAt: item.firstSeenAt,
            lastSeenAt: item.lastSeenAt,
            addedAt: firstSeenMs,
            touchedAt: lastSeenMs,
            attemptCount: item.attemptCount,
            sortTime: lastSeenMs
        };
    }

    // Open entries are keyed by shellyID, the shape the frontend expects for these cards
    private static storeWaitingRoomItem(
        entry: WaitingEntry
    ): UnifiedWaitingRoomEntry {
        return {
            source: 'device_ingress',
            waitingRoomKind: 'device_ingress',
            entryId: entry.shellyID,
            shellyID: entry.shellyID,
            state: 'open',
            status: withResolvedDeviceModel(entry.shellyID, entry.jdoc),
            organizationId: entry.organizationId,
            securityModel: Unified.securityModelForAuthMethod(entry.authMethod),
            authMethod: entry.authMethod,
            firstSeenAt: entry.firstSeenAt,
            lastSeenAt: entry.lastSeenAt,
            addedAt: entry.firstSeenAt,
            touchedAt: entry.lastSeenAt,
            sortTime: entry.lastSeenAt
        };
    }

    private static securityModelForAuthMethod(
        authMethod: WaitingEntry['authMethod']
    ): DeviceIngressSecurityModel | undefined {
        if (authMethod === 'certificate') return 'certificate';
        if (authMethod === 'token') return 'direct_token';
        return undefined;
    }

    private static ingressFetchLimit(): number {
        return Math.max(tuning.waitingRoom.max, MAX_LIST_LIMIT);
    }
}

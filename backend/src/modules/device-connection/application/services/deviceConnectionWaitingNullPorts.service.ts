import {
    Injectable,
    type OnModuleDestroy,
    type OnModuleInit
} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {RATE_LIMITER_TTL_MS} from '@platform/redis/ports';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';
import {mergeStatusObjects} from '@platform/shared/utils/statusMerge';

import type {WaitingEntry, WaitingStorePort} from '@platform/redis/ports';

// claim is a synchronous delete-and-return, atomic on Node's single thread
type NullWaitingEntry = WaitingEntry & {expiresAt: number};

/** What DeviceConnectionWaitingNullPortsService offers its takers. */
interface WaitingNullPortsContract
    extends Pick<
        DeviceConnectionWaitingNullPortsService,
        | 'nullWaitingStore'
        | 'sweepNullWaitingMapsForTests'
        | 'nullRejectedCooldownSizeForTests'
    > {}

@Injectable()
export class DeviceConnectionWaitingNullPortsService
    implements WaitingNullPortsContract, OnModuleInit, OnModuleDestroy
{
    private readonly nullWaitingByOrg = new Map<
        string,
        Map<string, NullWaitingEntry>
    >();
    private readonly nullRejectedCooldown = new Map<string, number>();
    readonly nullWaitingStore: WaitingStorePort = {
        upsert: async (entry: WaitingEntry): Promise<boolean> => {
            const org = this.nullWaitingOrg(entry.organizationId);
            const now = Date.now();
            const live = this.nullWaitingLiveCount(org, now);
            const isNew = !org.has(entry.shellyID);
            if (isNew && live >= tuning.waitingRoom.maxPerOrg) return false;
            org.set(entry.shellyID, {
                ...entry,
                expiresAt: now + tuning.waitingRoom.redisTtlSec * 1000
            });
            return true;
        },
        get: async (
            organizationId: string,
            shellyID: string
        ): Promise<WaitingEntry | null> => {
            const entry = this.nullWaitingByOrg
                .get(organizationId)
                ?.get(shellyID);
            if (!entry || entry.expiresAt <= Date.now()) return null;
            return this.stripExpiry(entry);
        },
        restoreClaimed: async (entry: WaitingEntry): Promise<void> => {
            this.nullWaitingOrg(entry.organizationId).set(entry.shellyID, {
                ...entry,
                expiresAt: Date.now() + tuning.waitingRoom.redisTtlSec * 1000
            });
        },
        isPending: async (
            organizationId: string,
            shellyID: string
        ): Promise<boolean> => {
            const entry = this.nullWaitingByOrg
                .get(organizationId)
                ?.get(shellyID);
            return entry !== undefined && entry.expiresAt > Date.now();
        },
        heartbeat: async (
            organizationId: string,
            shellyID: string
        ): Promise<void> => {
            this.mutateLiveNullEntry(organizationId, shellyID, () => {});
        },
        mergeStatus: async (
            organizationId: string,
            shellyID: string,
            status: Record<string, unknown>
        ): Promise<boolean> => {
            // Deep merge, as in the redis port, so a partial enrichment doesn't wipe device.model/ver
            return this.mutateLiveNullEntry(
                organizationId,
                shellyID,
                (entry) => {
                    entry.jdoc = mergeStatusObjects(entry.jdoc, status);
                }
            );
        },
        listByOrg: async (organizationId: string): Promise<WaitingEntry[]> => {
            const org = this.nullWaitingByOrg.get(organizationId);
            if (!org) return [];
            const now = Date.now();
            const out: WaitingEntry[] = [];
            for (const [id, entry] of org) {
                if (entry.expiresAt <= now) org.delete(id);
                else out.push(this.stripExpiry(entry));
            }
            return out;
        },
        countByOrg: async (organizationId: string): Promise<number> => {
            const org = this.nullWaitingByOrg.get(organizationId);
            if (!org) return 0;
            return this.nullWaitingLiveCount(org, Date.now());
        },
        claim: async (
            organizationId: string,
            shellyID: string
        ): Promise<WaitingEntry | null> => {
            const org = this.nullWaitingByOrg.get(organizationId);
            if (!org) return null;
            const entry = org.get(shellyID);
            if (!entry) return null;
            org.delete(shellyID);
            if (entry.expiresAt <= Date.now()) return null;
            return this.stripExpiry(entry);
        },
        remove: async (
            organizationId: string,
            shellyID: string
        ): Promise<void> => {
            this.nullWaitingByOrg.get(organizationId)?.delete(shellyID);
        },
        markRejected: async (
            organizationId: string,
            shellyID: string,
            ttlSec: number
        ): Promise<void> => {
            const key = this.rejectedCooldownKey(organizationId, shellyID);
            this.nullRejectedCooldown.set(key, Date.now() + ttlSec * 1000);
        },
        isRejected: async (
            organizationId: string,
            shellyID: string
        ): Promise<boolean> => {
            const key = this.rejectedCooldownKey(organizationId, shellyID);
            const expiresAt = this.nullRejectedCooldown.get(key);
            if (expiresAt === undefined) return false;
            if (expiresAt <= Date.now()) {
                this.nullRejectedCooldown.delete(key);
                return false;
            }
            return true;
        }
    };
    private nullWaitingOrg(
        organizationId: string
    ): Map<string, NullWaitingEntry> {
        let org = this.nullWaitingByOrg.get(organizationId);
        if (!org) {
            org = new Map();
            this.nullWaitingByOrg.set(organizationId, org);
        }
        return org;
    }
    private nullWaitingLiveCount(
        org: Map<string, NullWaitingEntry>,
        now: number
    ): number {
        let live = 0;
        for (const [id, entry] of org) {
            if (entry.expiresAt <= now) org.delete(id);
            else live++;
        }
        return live;
    }
    private stripExpiry(entry: NullWaitingEntry): WaitingEntry {
        const {expiresAt: _drop, ...rest} = entry;
        return rest;
    }
    private rejectedCooldownKey(
        organizationId: string,
        shellyID: string
    ): string {
        return `${organizationId}:${shellyID}`;
    }
    sweepNullWaitingMapsForTests(now = Date.now()): void {
        this.sweepWaitingMaps(now);
    }
    nullRejectedCooldownSizeForTests(): number {
        return this.nullRejectedCooldown.size;
    }
    private sweepWaitingMaps(now: number): void {
        for (const [key, expiresAt] of this.nullRejectedCooldown) {
            if (expiresAt <= now) this.nullRejectedCooldown.delete(key);
        }
        for (const [orgId, org] of this.nullWaitingByOrg) {
            if (this.nullWaitingLiveCount(org, now) === 0)
                this.nullWaitingByOrg.delete(orgId);
        }
    }
    // Mutate a live entry and refresh TTL; no-op if gone or expired, as in the redis port
    private mutateLiveNullEntry(
        organizationId: string,
        shellyID: string,
        mutate: (entry: NullWaitingEntry) => void
    ): boolean {
        const entry = this.nullWaitingByOrg.get(organizationId)?.get(shellyID);
        if (!entry || entry.expiresAt <= Date.now()) return false;
        mutate(entry);
        entry.lastSeenAt = Date.now();
        entry.expiresAt =
            entry.lastSeenAt + tuning.waitingRoom.redisTtlSec * 1000;
        return true;
    }

    constructor(parts: NullPortParts) {
        parts.register({
            nullWaitingStore: this.nullWaitingStore,
            sweepNullWaitingMapsForTests:
                this.sweepNullWaitingMapsForTests.bind(this),
            nullRejectedCooldownSizeForTests:
                this.nullRejectedCooldownSizeForTests.bind(this)
        });
    }

    private sweepTimer: NodeJS.Timeout | undefined;

    onModuleInit(): void {
        this.sweepTimer = setInterval(
            () => this.sweepWaitingMaps(Date.now()),
            RATE_LIMITER_TTL_MS
        );
        this.sweepTimer.unref();
    }

    onModuleDestroy(): void {
        clearInterval(this.sweepTimer);
        this.sweepTimer = undefined;
    }
}

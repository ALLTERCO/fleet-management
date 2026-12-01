import {Injectable} from '@nestjs/common';
import {loadRetiredExternalIds} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

// Hides retired devices that keep reporting from live lists; seeded at boot, kept by RPCs

/** The retired and deleted device sets, as the facade, app's device infra and the retired devices adapter use them. */
interface RetiredDeviceSets {
    markRetired(externalId: string): void;
    markRestored(externalId: string): void;
    isRetired(externalId: string): boolean;
    markDeleted(externalId: string, atMs?: number): void;
    isDeleted(externalId: string): boolean;
    deletedCount(): number;
    replaceDeleted(externalIds: readonly string[], asOfMs: number): void;
    excludeRetired<T extends {shellyID: string}>(devices: readonly T[]): T[];
    seedRetiredDevices(): Promise<void>;
}

/** The retired and deleted device sets; one instance serves the whole app. */
@Injectable()
export class RetiredDevices implements RetiredDeviceSets {
    private readonly logger = getLogger('retired-devices');
    private readonly retired = new Set<string>();

    // Deleted devices awaiting purge, with when this process learned of it; fully hidden
    private readonly deleted = new Map<string, number>();

    public markRetired(externalId: string): void {
        this.retired.add(externalId);
    }

    public markRestored(externalId: string): void {
        this.retired.delete(externalId);
    }

    public isRetired(externalId: string): boolean {
        return this.retired.has(externalId);
    }

    public markDeleted(externalId: string, atMs = Date.now()): void {
        this.deleted.set(externalId, atMs);
        this.retired.add(externalId);
    }

    public isDeleted(externalId: string): boolean {
        return this.deleted.has(externalId);
    }

    public deletedCount(): number {
        return this.deleted.size;
    }

    // Drop only entries older than asOfMs; a later mark may be missing from an earlier read
    public replaceDeleted(
        externalIds: readonly string[],
        asOfMs: number
    ): void {
        const current = new Set(externalIds);
        for (const [id, atMs] of this.deleted) {
            if (!current.has(id) && atMs < asOfMs) {
                this.deleted.delete(id);
                this.retired.delete(id);
            }
        }
        for (const id of current) {
            if (!this.deleted.has(id)) this.markDeleted(id, asOfMs);
        }
    }

    // The one place lists hide retired devices, so production and tests share the predicate
    public excludeRetired<T extends {shellyID: string}>(
        devices: readonly T[]
    ): T[] {
        return devices.filter((d) => !this.retired.has(d.shellyID));
    }

    // Seed from the database so retired devices stay hidden across restarts.
    public async seedRetiredDevices(): Promise<void> {
        const ids = await loadRetiredExternalIds();
        this.retired.clear();
        for (const id of ids) this.retired.add(id);
        this.logger.info(
            'retired-device set seeded: %d device(s)',
            this.retired.size
        );
    }
}

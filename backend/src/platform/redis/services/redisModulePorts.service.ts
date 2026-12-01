// Where the Redis-backed ports that a module owns are listed; each module's provider lists its entries when Nest builds it, and installRedisServices reads them at boot.
import {Injectable} from '@nestjs/common';

import type {Redis} from 'ioredis';
import type {RedisCleanupCheckpoint} from '../RedisStream';

/** Deletes one organization's keys that a module's Redis ports own. */
export type RedisModulePurge = (
    redis: Redis,
    organizationId: string,
    scope: RedisCleanupCheckpoint
) => Promise<unknown>;

/** What RedisModulePorts offers its takers. */
export interface RedisModulePortsContract
    extends Pick<
        RedisModulePorts,
        'register' | 'part' | 'addPurge' | 'purges'
    > {}

@Injectable()
export class RedisModulePorts implements RedisModulePortsContract {
    private readonly entries = new Map<string, unknown>();
    private readonly purgeList: RedisModulePurge[] = [];

    /** Lists Redis-backed ports by name. */
    register(entries: Record<string, unknown>): void {
        for (const [name, value] of Object.entries(entries))
            this.entries.set(name, value);
    }

    /** One listed port, or undefined while its owner has not been built. */
    part<T>(name: string): T | undefined {
        return this.entries.get(name) as T | undefined;
    }

    /** Lists a purge the organization deletion runs, after the purges listed before it. */
    addPurge(purge: RedisModulePurge): void {
        this.purgeList.push(purge);
    }

    purges(): readonly RedisModulePurge[] {
        return this.purgeList;
    }
}

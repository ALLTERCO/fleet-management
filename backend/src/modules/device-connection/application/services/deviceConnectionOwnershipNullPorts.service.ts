import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';

import type {
    DeviceIdentityFencePort,
    DeviceOwnershipClaim,
    DeviceOwnershipPort,
    DeviceOwnershipRenewal
} from '@platform/redis/ports';

/** What DeviceConnectionOwnershipNullPortsService offers its takers. */
interface DeviceOwnershipNullPortsContract
    extends Pick<
        DeviceConnectionOwnershipNullPortsService,
        'nullDeviceIdentityFence' | 'nullDeviceOwnership'
    > {}

@Injectable()
export class DeviceConnectionOwnershipNullPortsService
    implements DeviceOwnershipNullPortsContract
{
    // Connection-scoped leases so single-process reconnect behavior matches the Redis adapter
    private readonly nullOwned = new Map<
        string,
        {ownerId: string; leaseId: string}
    >();
    private readonly nullIdentityFences = new Map<string, string>();
    readonly nullDeviceIdentityFence: DeviceIdentityFencePort = {
        acquire: async (shellyIDs, token) => {
            const ids = [...new Set(shellyIDs)].sort();
            if (ids.some((id) => this.nullIdentityFences.has(id))) return false;
            for (const id of ids) this.nullIdentityFences.set(id, token);
            return true;
        },
        release: async (shellyIDs, token) => {
            for (const id of new Set(shellyIDs)) {
                if (this.nullIdentityFences.get(id) === token) {
                    this.nullIdentityFences.delete(id);
                }
            }
        }
    };
    readonly nullDeviceOwnership: DeviceOwnershipPort = {
        claim: async (lease): Promise<DeviceOwnershipClaim> => {
            if (this.nullIdentityFences.has(lease.shellyID)) return 'taken';
            const current = this.nullOwned.get(lease.shellyID);
            if (current && current.ownerId !== lease.ownerId) return 'taken';
            this.nullOwned.set(lease.shellyID, lease);
            return 'claimed';
        },
        heartbeatMany: async (
            leases,
            _ttlMs,
            reclaimMissing = false
        ): Promise<readonly DeviceOwnershipRenewal[]> => {
            return leases.map((lease) => {
                const current = this.nullOwned.get(lease.shellyID);
                if (
                    current?.ownerId === lease.ownerId &&
                    current.leaseId === lease.leaseId
                ) {
                    return 'held';
                }
                if (
                    !current &&
                    reclaimMissing &&
                    !this.nullIdentityFences.has(lease.shellyID)
                ) {
                    this.nullOwned.set(lease.shellyID, lease);
                    return 'held';
                }
                return 'lost';
            });
        },
        release: async (lease): Promise<void> => {
            const current = this.nullOwned.get(lease.shellyID);
            if (
                current?.ownerId === lease.ownerId &&
                current.leaseId === lease.leaseId
            ) {
                this.nullOwned.delete(lease.shellyID);
            }
        },
        owner: async (shellyID: string): Promise<string | null> => {
            return this.nullOwned.get(shellyID)?.ownerId ?? null;
        }
    };

    constructor(parts: NullPortParts) {
        parts.register({
            nullDeviceIdentityFence: this.nullDeviceIdentityFence,
            nullDeviceOwnership: this.nullDeviceOwnership
        });
    }
}

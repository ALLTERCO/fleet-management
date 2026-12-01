import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config/tuning';
import {NullPortParts} from '../../../../platform/redis/services/redisNullParts.service';
import {BoundedMap} from '../../../../platform/shared/services/boundedMap';

import type {
    BluetoothRouteCachePort,
    BluetoothTelemetryArbiterPort
} from '../../../../platform/redis/ports';

/** What BluetoothNullPorts offers its takers. */
export interface BluetoothNullPortsContract
    extends Pick<
        BluetoothNullPorts,
        | 'nullBluetoothRouteCache'
        | 'nullBluetoothTelemetryArbiter'
        | 'clearNullBluetoothRouteCacheForTests'
        | 'clearNullBluetoothTelemetryArbiterForTests'
    > {}

@Injectable()
export class BluetoothNullPorts implements BluetoothNullPortsContract {
    private readonly nullBluetoothRouteGenerations = new Map<string, number>();
    private readonly nullBluetoothGatewayRouteGenerations = new Map<
        string,
        number
    >();
    private readonly nullBluetoothRoutes = new Map<
        string,
        {generation: string; payload: string; expiresAt: number}
    >();
    readonly nullBluetoothRouteCache: BluetoothRouteCachePort = {
        read: async (organizationId, gatewayExternalId) => {
            const key = this.nullBluetoothRouteKey(
                organizationId,
                gatewayExternalId
            );
            const generation = `${this.nullBluetoothRouteGenerations.get(organizationId) ?? 0}:${this.nullBluetoothGatewayRouteGenerations.get(key) ?? 0}`;
            const entry = this.nullBluetoothRoutes.get(key);
            if (
                !entry ||
                entry.generation !== generation ||
                entry.expiresAt <= Date.now()
            ) {
                if (entry) this.nullBluetoothRoutes.delete(key);
                return {generation, payload: null};
            }
            return {generation, payload: entry.payload};
        },
        readMany: async (organizationId, gatewayExternalIds) => {
            return new Map(
                await Promise.all(
                    gatewayExternalIds.map(
                        async (gatewayExternalId) =>
                            [
                                gatewayExternalId,
                                await this.nullBluetoothRouteCache.read(
                                    organizationId,
                                    gatewayExternalId
                                )
                            ] as const
                    )
                )
            );
        },
        setIfCurrent: async (
            organizationId,
            gatewayExternalId,
            generation,
            payload,
            ttlSec
        ) => {
            const key = this.nullBluetoothRouteKey(
                organizationId,
                gatewayExternalId
            );
            const current = `${this.nullBluetoothRouteGenerations.get(organizationId) ?? 0}:${this.nullBluetoothGatewayRouteGenerations.get(key) ?? 0}`;
            if (current !== generation) return false;
            this.nullBluetoothRoutes.set(key, {
                generation,
                payload,
                expiresAt: Date.now() + ttlSec * 1000
            });
            return true;
        },
        setManyIfCurrent: async (organizationId, entries, ttlSec) => {
            return Promise.all(
                entries.map((entry) =>
                    this.nullBluetoothRouteCache.setIfCurrent(
                        organizationId,
                        entry.gatewayExternalId,
                        entry.generation,
                        entry.payload,
                        ttlSec
                    )
                )
            );
        },
        invalidateGateway: async (organizationId, gatewayExternalId) => {
            const key = this.nullBluetoothRouteKey(
                organizationId,
                gatewayExternalId
            );
            const generation =
                (this.nullBluetoothGatewayRouteGenerations.get(key) ?? 0) + 1;
            this.nullBluetoothGatewayRouteGenerations.set(key, generation);
            this.nullBluetoothRoutes.delete(key);
            return generation;
        },
        invalidateOrg: async (organizationId) => {
            const generation =
                (this.nullBluetoothRouteGenerations.get(organizationId) ?? 0) +
                1;
            this.nullBluetoothRouteGenerations.set(organizationId, generation);
            return generation;
        }
    };
    private readonly nullBluetoothTelemetryOwners = new BoundedMap<
        string,
        {gatewayExternalId: string; expiresAt: number}
    >({maxSize: tuning.virtualDevice.bluTelemetryOwnerMaxEntries});
    readonly nullBluetoothTelemetryArbiter: BluetoothTelemetryArbiterPort = {
        acceptMany: async (claims, ttlMs) => {
            const now = Date.now();
            return claims.map((claim) => {
                const key = `${claim.organizationId}\0${claim.bluetoothDeviceListId}\0${claim.packetKey}`;
                const current = this.nullBluetoothTelemetryOwners.get(key);
                if (current && current.expiresAt > now) {
                    return (
                        current.gatewayExternalId === claim.gatewayExternalId
                    );
                }
                this.nullBluetoothTelemetryOwners.set(key, {
                    gatewayExternalId: claim.gatewayExternalId,
                    expiresAt: now + ttlMs
                });
                return true;
            });
        }
    };
    private nullBluetoothRouteKey(
        organizationId: string,
        gatewayExternalId: string
    ): string {
        return `${organizationId}\0${gatewayExternalId}`;
    }
    clearNullBluetoothRouteCacheForTests(): void {
        this.nullBluetoothRouteGenerations.clear();
        this.nullBluetoothGatewayRouteGenerations.clear();
        this.nullBluetoothRoutes.clear();
    }
    clearNullBluetoothTelemetryArbiterForTests(): void {
        this.nullBluetoothTelemetryOwners.clear();
    }

    constructor(parts: NullPortParts) {
        parts.register({
            nullBluetoothRouteCache: this.nullBluetoothRouteCache,
            nullBluetoothTelemetryArbiter: this.nullBluetoothTelemetryArbiter,
            clearNullBluetoothRouteCacheForTests:
                this.clearNullBluetoothRouteCacheForTests.bind(this),
            clearNullBluetoothTelemetryArbiterForTests:
                this.clearNullBluetoothTelemetryArbiterForTests.bind(this)
        });
    }
}

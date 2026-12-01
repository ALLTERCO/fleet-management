import {Injectable} from '@nestjs/common';

import {
    bumpReservation,
    reserved
} from '../../../../utils/deviceConnectionShellyIngressLimits.util';
import {IpReconnectLimiterFactory} from './deviceConnectionIpReconnectLimiterFactory.service';

import type {DeviceIngressRejectionReason} from '@contracts/deviceIngress';
import type {IpReconnectLimits} from '../../../../types/web/ws/handlers/deviceConnectionIpReconnectLimiterFactory.types';
import type {ConnectionReservation} from '../../../../types/web/ws/handlers/deviceConnectionShellyIngressLimits.types';
import type {ReconnectLimiter} from '../../../WaitingRoom/ReconnectLimiter';

/** The keys a trusted connection reserves a slot on. */
interface ReservationContext {
    identityId: string;
    organizationId: string;
}

/** The connection caps of the ingress config. */
interface ConnectionCaps {
    maxConnectionsPerIdentity: number;
    maxConnectionsPerOrg: number;
    maxConnectionsPerIp: number;
}

/** The live connection counts of the registry. */
interface LiveConnectionCounts {
    countIdentityConnections(identityId: string): number;
    countOrganizationConnections(organizationId: string): number;
    countRemoteAddressConnections(remoteAddressHash: string | null): number;
}

/** The per-IP reconnect settings of the ingress config. */
interface IpReconnectConfig {
    reconnectIpKeyMax: number;
    reconnectIpWindowMs: number;
    reconnectIpMaxPerWindow: number;
    reconnectIpBlockMs: number;
}

/** The reservation tally a recognized connection is counted against. */
type ReservationTable = 'organization' | 'remoteAddress';

/** What DeviceConnectionShellyIngressLimitsService offers the ingress gate. */
interface ShellyIngressLimitsContract
    extends Pick<
        DeviceConnectionShellyIngressLimitsService,
        | 'reserveConnectionSlot'
        | 'reservedOn'
        | 'ipReconnectAllowed'
        | 'clearReservationsForTests'
        | 'clearIpReconnectForTests'
    > {}

/** Process-local: reserved-not-yet-registered slots and the per-IP reconnect cap */
@Injectable()
export class DeviceConnectionShellyIngressLimitsService
    implements ShellyIngressLimitsContract
{
    // No await between read and write, so adding to live counts closes the race at cap-1
    private readonly reservedByIdentity = new Map<string, number>();
    private readonly reservedByOrganization = new Map<string, number>();
    private readonly reservedByRemoteAddress = new Map<string, number>();

    // Keyed on the server-resolved peer IP, not the claimed src; built lazily from config
    private ipReconnectLimiter: ReconnectLimiter | null = null;
    private ipReconnectLimiterConfig: IpReconnectLimits | null = null;

    public constructor(private readonly limiters: IpReconnectLimiterFactory) {}

    // Atomic: check every cap, then claim all three keys; no await between reads and writes
    public reserveConnectionSlot(
        remoteHash: string | null,
        context: ReservationContext,
        config: ConnectionCaps,
        deps: LiveConnectionCounts
    ): ConnectionReservation {
        const reason = this.connectionCapReason(
            remoteHash,
            context,
            config,
            deps
        );
        if (reason) return {reason, release: () => {}};
        bumpReservation(this.reservedByIdentity, context.identityId, 1);
        bumpReservation(this.reservedByOrganization, context.organizationId, 1);
        if (remoteHash)
            bumpReservation(this.reservedByRemoteAddress, remoteHash, 1);
        return {
            reason: null,
            release: () => this.releaseSlot(context, remoteHash)
        };
    }

    /** Slots reserved on one organization or remote address key. */
    public reservedOn(table: ReservationTable, key: string | null): number {
        return reserved(
            table === 'organization'
                ? this.reservedByOrganization
                : this.reservedByRemoteAddress,
            key
        );
    }

    public ipReconnectAllowed(
        remoteHash: string | null,
        config: IpReconnectConfig
    ): boolean {
        const limiter = this.resolveIpReconnectLimiter(config);
        const key = remoteHash ?? 'unknown';
        return limiter.check(key).allowed;
    }

    // Pending reservations are process-local; tests must start from a clean tally.
    public clearReservationsForTests(): void {
        this.reservedByIdentity.clear();
        this.reservedByOrganization.clear();
        this.reservedByRemoteAddress.clear();
    }

    // The per-IP reconnect limiter is process-local; tests must start clean.
    public clearIpReconnectForTests(): void {
        this.ipReconnectLimiter?.clearAll();
        this.ipReconnectLimiter = null;
        this.ipReconnectLimiterConfig = null;
    }

    private releaseSlot(
        context: ReservationContext,
        remoteHash: string | null
    ): void {
        bumpReservation(this.reservedByIdentity, context.identityId, -1);
        bumpReservation(
            this.reservedByOrganization,
            context.organizationId,
            -1
        );
        if (remoteHash)
            bumpReservation(this.reservedByRemoteAddress, remoteHash, -1);
    }

    private connectionCapReason(
        remoteHash: string | null,
        context: ReservationContext,
        config: ConnectionCaps,
        deps: LiveConnectionCounts
    ): DeviceIngressRejectionReason | null {
        if (
            deps.countIdentityConnections(context.identityId) +
                reserved(this.reservedByIdentity, context.identityId) >=
            config.maxConnectionsPerIdentity
        ) {
            return 'connection_cap_reached';
        }
        if (
            deps.countOrganizationConnections(context.organizationId) +
                reserved(this.reservedByOrganization, context.organizationId) >=
            config.maxConnectionsPerOrg
        ) {
            return 'connection_cap_reached';
        }
        if (
            deps.countRemoteAddressConnections(remoteHash) +
                reserved(this.reservedByRemoteAddress, remoteHash) >=
            config.maxConnectionsPerIp
        ) {
            return 'connection_cap_reached';
        }
        return null;
    }

    private resolveIpReconnectLimiter(
        config: IpReconnectConfig
    ): ReconnectLimiter {
        const wanted = {
            keyMax: config.reconnectIpKeyMax,
            windowMs: config.reconnectIpWindowMs,
            maxPerWindow: config.reconnectIpMaxPerWindow,
            blockMs: config.reconnectIpBlockMs
        };
        if (!this.ipReconnectLimiter || !this.sameLimiterConfig(wanted)) {
            this.ipReconnectLimiter = this.limiters.create(wanted);
            this.ipReconnectLimiterConfig = wanted;
        }
        return this.ipReconnectLimiter;
    }

    private sameLimiterConfig(wanted: IpReconnectLimits): boolean {
        const current = this.ipReconnectLimiterConfig;
        return (
            current !== null &&
            current.keyMax === wanted.keyMax &&
            current.windowMs === wanted.windowMs &&
            current.maxPerWindow === wanted.maxPerWindow &&
            current.blockMs === wanted.blockMs
        );
    }
}

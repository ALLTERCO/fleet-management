import {Injectable} from '@nestjs/common';

import type {
    WaitingRoomProbe,
    WaitingRoomProbeRegistration
} from '../../types/deviceIngress/deviceConnectionWaitingRoomProbeRegistry.types';

/** What WaitingRoomProbeRegistry offers its takers. */
interface WaitingRoomProbeRegistryContract
    extends Pick<
        WaitingRoomProbeRegistry,
        | 'registerWaitingRoomProbe'
        | 'unregisterWaitingRoomProbe'
        | 'getWaitingRoomProbe'
        | 'clearWaitingRoomProbesForTests'
    > {}

@Injectable()
export class WaitingRoomProbeRegistry
    implements WaitingRoomProbeRegistryContract
{
    // org -> externalId -> probe, nested so the id parts can never collide into one key
    private readonly probes = new Map<string, Map<string, WaitingRoomProbe>>();

    registerWaitingRoomProbe(registration: WaitingRoomProbeRegistration): void {
        const byExternalId =
            this.probes.get(registration.organizationId) ??
            new Map<string, WaitingRoomProbe>();
        byExternalId.set(registration.reportedExternalId, registration.probe);
        this.probes.set(registration.organizationId, byExternalId);
    }

    // Identity-checked so an old socket cannot delete the new socket's handle
    unregisterWaitingRoomProbe(
        registration: WaitingRoomProbeRegistration
    ): void {
        const byExternalId = this.probes.get(registration.organizationId);
        if (!byExternalId) return;
        if (
            byExternalId.get(registration.reportedExternalId) !==
            registration.probe
        )
            return;
        byExternalId.delete(registration.reportedExternalId);
        if (byExternalId.size === 0)
            this.probes.delete(registration.organizationId);
    }

    getWaitingRoomProbe(
        organizationId: string,
        reportedExternalId: string
    ): WaitingRoomProbe | null {
        return this.probes.get(organizationId)?.get(reportedExternalId) ?? null;
    }

    clearWaitingRoomProbesForTests(): void {
        this.probes.clear();
    }
}

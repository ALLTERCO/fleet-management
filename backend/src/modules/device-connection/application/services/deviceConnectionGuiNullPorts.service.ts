import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';
import {sweepExpiredMap} from '@platform/redis/utils/redisSweepExpired.util';

import type {DeviceGuiSessionPort} from '@platform/redis/ports';

interface NullDeviceGuiEntry {
    value: string;
    expiresAt: number;
}

/** What DeviceConnectionGuiNullPortsService offers its takers. */
interface DeviceGuiNullPortsContract
    extends Pick<
        DeviceConnectionGuiNullPortsService,
        'nullDeviceGuiSessions'
    > {}

@Injectable()
export class DeviceConnectionGuiNullPortsService
    implements DeviceGuiNullPortsContract
{
    private readonly nullDeviceGuiSessionStore = new Map<
        string,
        NullDeviceGuiEntry
    >();
    private readonly nullDeviceGuiAttestations = new Map<
        string,
        NullDeviceGuiEntry
    >();
    private readonly nullDeviceGuiSlots = new Map<string, NullDeviceGuiEntry>();
    private readonly nullDeviceGuiRevocationHandlers = new Set<
        (sessionId: string) => void
    >();
    private readonly NULL_DEVICE_GUI_MAX = 10_000;
    readonly nullDeviceGuiSessions: DeviceGuiSessionPort = {
        create: async (input) => {
            const now = Date.now();
            sweepExpiredMap(this.nullDeviceGuiSessionStore, now);
            sweepExpiredMap(this.nullDeviceGuiAttestations, now);
            sweepExpiredMap(this.nullDeviceGuiSlots, now);
            const replacedSessionId = this.readDeviceGuiEntry(
                this.nullDeviceGuiSlots,
                input.slotId,
                false
            );
            if (replacedSessionId) {
                this.nullDeviceGuiSessionStore.delete(replacedSessionId);
                this.nullDeviceGuiAttestations.delete(replacedSessionId);
            }
            if (
                this.nullDeviceGuiSessionStore.size >= this.NULL_DEVICE_GUI_MAX
            ) {
                throw new Error('Device GUI session capacity reached');
            }
            this.nullDeviceGuiSessionStore.set(input.sessionId, {
                value: input.session,
                expiresAt: now + input.ttlSec * 1000
            });
            this.nullDeviceGuiSlots.set(input.slotId, {
                value: input.sessionId,
                expiresAt: now + input.ttlSec * 1000
            });
            return replacedSessionId;
        },
        get: async (sessionId) => {
            return this.readDeviceGuiEntry(
                this.nullDeviceGuiSessionStore,
                sessionId,
                false
            );
        },
        isAttested: async (sessionId) => {
            return (
                this.readDeviceGuiEntry(
                    this.nullDeviceGuiAttestations,
                    sessionId,
                    false
                ) !== null
            );
        },
        markAttested: async (sessionId, ttlSec) => {
            this.nullDeviceGuiAttestations.set(sessionId, {
                value: '1',
                expiresAt: Date.now() + ttlSec * 1000
            });
        },
        delete: async (sessionId) => {
            this.nullDeviceGuiSessionStore.delete(sessionId);
            this.nullDeviceGuiAttestations.delete(sessionId);
        },
        publishRevoked: async (sessionId) => {
            for (const handler of this.nullDeviceGuiRevocationHandlers) {
                handler(sessionId);
            }
        },
        onRevoked: async (handler) => {
            this.nullDeviceGuiRevocationHandlers.add(handler);
        }
    };
    private readDeviceGuiEntry(
        store: Map<string, NullDeviceGuiEntry>,
        key: string,
        consume: boolean
    ): string | null {
        const entry = store.get(key);
        if (!entry) return null;
        if (consume || entry.expiresAt <= Date.now()) store.delete(key);
        return entry.expiresAt > Date.now() ? entry.value : null;
    }

    constructor(parts: NullPortParts) {
        parts.register({
            nullDeviceGuiSessions: this.nullDeviceGuiSessions
        });
    }
}

import {Injectable} from '@nestjs/common';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';
import {sweepExpiredMap} from '@platform/redis/utils/redisSweepExpired.util';

import {CONN_METRIC} from '../types/deviceConnectionMetrics.types';

import type {
    DeviceIngestPort,
    DeviceShadowPort,
    DeviceTrustCachePort,
    DeviceTrustSignalsPort,
    IngressAuditPort
} from '@platform/redis/ports';

interface NullTrustEntry {
    value: string;
    expiresAt: number;
}

/** What DeviceConnectionTrustNullPortsService offers its takers. */
interface DeviceTrustNullPortsContract
    extends Pick<
        DeviceConnectionTrustNullPortsService,
        | 'nullDeviceTrustSignals'
        | 'nullDeviceTrustCache'
        | 'clearNullDeviceTrustCacheForTests'
        | 'nullDeviceIngest'
        | 'nullIngressAudit'
        | 'nullDeviceShadow'
    > {}

@Injectable()
export class DeviceConnectionTrustNullPortsService
    implements DeviceTrustNullPortsContract
{
    readonly nullDeviceTrustSignals: DeviceTrustSignalsPort = {
        publish: async () => {},
        on: async () => {}
    };
    private readonly nullTrustCache = new Map<string, NullTrustEntry>();
    readonly nullDeviceTrustCache: DeviceTrustCachePort = {
        get: async (key) => {
            const entry = this.nullTrustCache.get(key);
            if (!entry) return null;
            if (entry.expiresAt <= Date.now()) {
                this.nullTrustCache.delete(key);
                return null;
            }
            return entry.value;
        },
        set: async (key, value, ttlSec) => {
            sweepExpiredMap(this.nullTrustCache);
            this.nullTrustCache.set(key, {
                value,
                expiresAt: Date.now() + ttlSec * 1000
            });
        },
        del: async (key) => {
            this.nullTrustCache.delete(key);
        }
    };
    clearNullDeviceTrustCacheForTests(): void {
        this.nullTrustCache.clear();
    }
    readonly nullDeviceIngest: DeviceIngestPort = {
        appendFrame: async () => {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceIngestBypassed
            );
        }
    };
    readonly nullIngressAudit: IngressAuditPort = {
        push: async () => {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.ingressAuditBypassed
            );
        },
        drain: async () => {
            return [];
        },
        size: async () => {
            return 0;
        }
    };
    // No-op: callers fall back to in-memory device state for cold hydrate.
    readonly nullDeviceShadow: DeviceShadowPort = {
        write: async (): Promise<void> => {},
        read: async (): Promise<Record<string, string> | null> => {
            return null;
        },
        drop: async (): Promise<void> => {}
    };

    constructor(
        parts: NullPortParts,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        parts.register({
            nullDeviceTrustSignals: this.nullDeviceTrustSignals,
            nullDeviceTrustCache: this.nullDeviceTrustCache,
            clearNullDeviceTrustCacheForTests:
                this.clearNullDeviceTrustCacheForTests.bind(this),
            nullDeviceIngest: this.nullDeviceIngest,
            nullIngressAudit: this.nullIngressAudit,
            nullDeviceShadow: this.nullDeviceShadow
        });
    }
}

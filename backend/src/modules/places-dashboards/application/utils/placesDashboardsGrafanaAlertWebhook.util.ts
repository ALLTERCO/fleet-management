import {timingSafeEqual} from 'node:crypto';

import type {GrafanaAlertEvent} from '../../public/types/placesDashboards.grafanaAlerts.types';
import type {
    GrafanaAlert,
    RateLimiter
} from '../types/placesDashboardsGrafanaAlertWebhook.types';
import type {GrafanaAlertPayload} from '../types/placesDashboardsGrafanaAlertWebhookRoutes.types';

export function createTokenBucket(
    capacity: number,
    refillPerSec: number
): RateLimiter {
    const state = {tokens: capacity, lastRefill: Date.now()};
    return {
        consume(now: number) {
            // Clamp backward clock skew to zero elapsed.
            const elapsedSec = Math.max(0, (now - state.lastRefill) / 1000);
            state.tokens = Math.min(
                capacity,
                state.tokens + elapsedSec * refillPerSec
            );
            if (now > state.lastRefill) state.lastRefill = now;
            if (state.tokens < 1) return false;
            state.tokens -= 1;
            return true;
        }
    };
}

export function createTokenBucketMap(
    capacity: number,
    refillPerSec: number
): RateLimiter {
    const buckets = new Map<string, RateLimiter>();
    return {
        consume(now: number, key = 'global') {
            let bucket = buckets.get(key);
            if (!bucket) {
                bucket = createTokenBucket(capacity, refillPerSec);
                buckets.set(key, bucket);
            }
            return bucket.consume(now);
        }
    };
}

export function isStringMap(value: unknown): value is Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    return Object.values(value).every((v) => typeof v === 'string');
}

export function isAlert(value: unknown): value is GrafanaAlert {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const v = value as Record<string, unknown>;
    if (v.status !== undefined && typeof v.status !== 'string') return false;
    if (v.fingerprint !== undefined && typeof v.fingerprint !== 'string') {
        return false;
    }
    if (v.labels !== undefined && !isStringMap(v.labels)) return false;
    if (v.annotations !== undefined && !isStringMap(v.annotations)) {
        return false;
    }
    return true;
}

export function parsePayload(value: unknown): GrafanaAlert[] {
    if (!value || typeof value !== 'object') return [];
    const alerts = (value as GrafanaAlertPayload).alerts;
    if (!Array.isArray(alerts)) return [];
    return alerts.filter(isAlert);
}

export function constantTimeEqual(a: string, b: string): boolean {
    const aBuf = Buffer.from(a, 'utf8');
    const bBuf = Buffer.from(b, 'utf8');
    if (aBuf.length !== bBuf.length) return false;
    return timingSafeEqual(aBuf, bBuf);
}

function alertLabel(alert: GrafanaAlert): string {
    return alert.labels?.alertname ?? alert.fingerprint ?? 'unnamed';
}

// Map a Grafana webhook alert to the engine's normalized event shape.
export function toGrafanaAlertEvent(alert: GrafanaAlert): GrafanaAlertEvent {
    const labels = alert.labels ?? {};
    const annotations = alert.annotations ?? {};
    return {
        status: alert.status === 'resolved' ? 'resolved' : 'firing',
        fingerprint: alert.fingerprint || alertLabel(alert),
        alertName: alertLabel(alert),
        summary:
            annotations.summary ??
            annotations.description ??
            alert.valueString ??
            '',
        labels,
        annotations
    };
}

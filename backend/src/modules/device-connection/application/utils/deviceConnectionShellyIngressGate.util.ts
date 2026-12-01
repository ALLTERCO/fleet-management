import {X509Certificate} from 'node:crypto';

import type {EnforcementBehavior} from '../types/deviceConnectionShellyIngressGate.types';
import type {ShellyIngressGateConfig} from '../types/web/ws/handlers/deviceConnectionShellyIngressGate.types';

export function enforcementBehavior(
    config: ShellyIngressGateConfig
): EnforcementBehavior {
    const mode = config.enabled ? config.enforcementMode : 'record_only';
    return {
        useLegacyPath: mode === 'record_only',
        grandfatherKnownDevices: mode === 'enforce_new'
    };
}

export function payloadTooLarge(
    rawData: Buffer,
    config: ShellyIngressGateConfig
): boolean {
    return rawData.byteLength > config.maxPayloadBytes;
}

export function firstHeaderValue(
    value: string | string[] | undefined
): string | null {
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
}

export function normalizePemHeader(value: string | null): string | null {
    if (!value) return null;
    const decoded = safeDecodeURIComponent(value);
    return decoded.includes('-----BEGIN CERTIFICATE-----') ? decoded : null;
}

function safeDecodeURIComponent(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

export function fingerprintFromPem(pem: string | null): string | null {
    if (!pem) return null;
    return parseFingerprintFromPem(pem);
}

function parseFingerprintFromPem(pem: string): string | null {
    try {
        return normalizeFingerprint(new X509Certificate(pem).fingerprint256);
    } catch {
        return null;
    }
}

export function normalizeFingerprint(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const normalized = value.replaceAll(':', '').trim().toLowerCase();
    return normalized.length > 0 ? normalized : null;
}

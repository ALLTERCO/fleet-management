// Values: * no check, ca.pem built-in bundle, user_ca.pem uploaded CA, auto
import {isIP} from 'node:net';

import {tuning} from '@platform/config/tuning';

import {
    isTlsUrl,
    PRIVATE_SUFFIXES,
    SSL_CA_BUILT_IN,
    SSL_CA_USER
} from '../../utils/deviceConnectionWsTrust.util';

export function configuredSslCa(): string {
    return tuning.deviceIngress.wsSslCa;
}

/** Best-effort: true for a public-CA-signable DNS name, not proof of what the edge presents */
export function isPublicDnsHost(serverUrl: string): boolean {
    let host: string;
    try {
        host = new URL(serverUrl).hostname.toLowerCase();
    } catch {
        return false;
    }
    if (host === '' || isIP(host.replace(/^\[|\]$/g, '')) !== 0) return false;
    const labels = host.split('.');
    if (labels.length < 2) return false;
    return !PRIVATE_SUFFIXES.includes(labels[labels.length - 1]);
}

/** ssl_ca a plan may name without an upload; undefined leaves the device's own value */
export function planSslCa(serverUrl: string): string | undefined {
    if (!isTlsUrl(serverUrl)) return undefined;
    const configured = configuredSslCa();
    if (configured === SSL_CA_BUILT_IN || configured === SSL_CA_USER) {
        return configured;
    }
    if (configured === 'auto' && isPublicDnsHost(serverUrl)) {
        return SSL_CA_BUILT_IN;
    }
    return undefined;
}

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {
    firstValue,
    normalizedOrigin,
    type OriginRequest
} from '../utils/webRequestOrigin.util';
import {
    type RequestOriginPort,
    RequestOriginSlot
} from './ports/requestOrigin.slot';
import {ProxyTrust} from './webProxyTrust.service';

import type {TLSSocket} from 'node:tls';

/** Origin checks that read the trusted proxy and editor origin settings per call. */
@Injectable()
export class RequestOrigin implements RequestOriginPort {
    constructor(private readonly proxyTrust: ProxyTrust) {}

    // Forwarded headers are believed from the edge subnet. An install that never
    // listed one keeps believing them, as the editor session check always did.
    private forwardedHeadersTrusted(req: OriginRequest): boolean {
        const cidrs = tuning.deviceIngress.trustedProxyCidrs;
        if (cidrs.length === 0) return true;
        return this.proxyTrust.isTrustedProxyAddress(
            req.socket?.remoteAddress,
            cidrs
        );
    }

    requestOrigin(req: OriginRequest): string | undefined {
        const trusted = this.forwardedHeadersTrusted(req);
        const host =
            (trusted
                ? firstValue(req.headers['x-forwarded-host'])
                : undefined) || firstValue(req.headers.host);
        if (!host) return undefined;
        const forwardedProto = trusted
            ? firstValue(req.headers['x-forwarded-proto'])?.toLowerCase()
            : undefined;
        const encrypted = (req.socket as TLSSocket | undefined)?.encrypted;
        const proto = forwardedProto || (encrypted ? 'https' : 'http');
        return `${proto}://${host}`;
    }

    /** The Origin header when it names this server or a configured editor origin. */
    allowedSessionOrigin(req: OriginRequest): string | undefined {
        const origin = firstValue(req.headers.origin);
        if (!origin) return undefined;
        if (origin === this.requestOrigin(req)) return origin;
        if (
            tuning.nodeRed.sessionAllowedOrigins.some(
                (allowed) => normalizedOrigin(allowed) === origin
            )
        ) {
            return origin;
        }
        return undefined;
    }

    /**
     * Browser write check. Sec-Fetch-Site same-origin or none passes; otherwise a
     * trusted Origin passes. A same-site sibling host is refused. A request with
     * neither header comes from a non-browser client and passes.
     */
    isTrustedBrowserRequest(req: OriginRequest): boolean {
        const site = firstValue(req.headers['sec-fetch-site'])?.toLowerCase();
        if (site === 'same-origin' || site === 'none') return true;
        if (firstValue(req.headers.origin) !== undefined) {
            return this.allowedSessionOrigin(req) !== undefined;
        }
        return site === undefined;
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
function origins(): RequestOriginPort {
    return RequestOriginSlot.ready();
}

export function requestOrigin(req: OriginRequest): string | undefined {
    return origins().requestOrigin(req);
}

export function allowedSessionOrigin(req: OriginRequest): string | undefined {
    return origins().allowedSessionOrigin(req);
}

export function isTrustedBrowserRequest(req: OriginRequest): boolean {
    return origins().isTrustedBrowserRequest(req);
}

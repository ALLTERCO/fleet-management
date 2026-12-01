/** Shared HTTP helpers for webhook-style adapters. */

import {lookup as dnsLookup} from 'node:dns/promises';
import * as net from 'node:net';

import {Injectable} from '@nestjs/common';
import {Agent, type Dispatcher, fetch as undiciFetch} from 'undici';

import {envInt} from '../../../../../../platform/config/envReader';
import {tuning} from '../../../../../../platform/config/tuning';
import {incrementCounter} from '../../../../../../platform/observability/services/counters';
import {
    EgressDeniedError,
    type EgressOptions,
    EgressPolicy
} from '../egressPolicy';
import {HttpBreaker} from './httpBreaker';

type ResolvedAddress = {address: string; family: number};
type DnsLookupAll = (host: string) => Promise<ResolvedAddress[]>;
type FetchLike = typeof fetch;
type FetchInitWithDispatcher = RequestInit & {dispatcher?: Dispatcher};
type DispatcherFactory = (address: string, family: number) => Dispatcher;
type LookupCallback = (
    err: Error | null,
    address: string | ResolvedAddress[],
    family?: number
) => void;

interface PublicHostResolution {
    dispatcher?: Dispatcher;
    close(): Promise<void>;
}

const defaultLookupAll: DnsLookupAll = async (host) =>
    (await dnsLookup(host, {all: true})) as ResolvedAddress[];
const defaultFetch = undiciFetch as unknown as FetchLike;

function pinnedLookup(address: string, family: number) {
    return (
        _hostname: string,
        options: {all?: boolean} | undefined,
        callback: LookupCallback
    ) => {
        if (options?.all) {
            callback(null, [{address, family}]);
            return;
        }
        callback(null, address, family);
    };
}

export function __pinnedLookupForTests(address: string, family: number) {
    return pinnedLookup(address, family);
}

function pinnedDispatcher(address: string, family: number): Dispatcher {
    return new Agent({
        connect: {
            lookup: pinnedLookup(address, family)
        }
    });
}

// POST replies only need a status; undici ends a longer body with an error so
// a hostile target cannot fill memory. Attachments keep the uncapped dispatcher.
function cappedPinnedDispatcher(address: string, family: number): Dispatcher {
    return new Agent({
        connect: {
            lookup: pinnedLookup(address, family)
        },
        maxResponseSize: tuning.delivery.responseMaxBytes
    });
}

function isResponseTooLarge(err: unknown): boolean {
    for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
        const code = (e as {code?: unknown}).code;
        if (code === 'UND_ERR_RES_EXCEEDED_MAX_SIZE') return true;
        e = (e as {cause?: unknown}).cause;
    }
    return false;
}

// SSRF guard: every resolved address goes through the egress policy
// (egressPolicy.ts). The first checked answer is pinned for the connection so
// DNS cannot change between check and connect.

export interface HttpPostResult {
    ok: boolean;
    status: number;
    bodyText: string;
    bodySnippet: string;
    /** Response headers — lowercased names. Adapters use this to surface
     *  Retry-After, workflow-run correlation URLs, etc. */
    headers: Record<string, string>;
}

export interface HttpPostOptions {
    headers?: Record<string, string>;
    timeoutMs?: number;
    /** Tenant scope for the per-(host, org) circuit breaker. Adapters
     *  pass `context.message.organizationId` through. */
    organizationId: string;
}

interface HttpPostRequest {
    url: string;
    body: string;
    headers: Record<string, string>;
    timeoutMs?: number;
    organizationId: string;
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname;
    } catch {
        return url;
    }
}

/** Parse Retry-After header (seconds or HTTP date). Returns undefined
 *  when header missing or unparseable. */
export function parseRetryAfterSec(
    headers: Record<string, string>
): number | undefined {
    const raw = headers['retry-after'];
    if (!raw) return undefined;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric >= 0) return Math.floor(numeric);
    const dateMs = Date.parse(raw);
    if (Number.isFinite(dateMs)) {
        const diff = Math.floor((dateMs - Date.now()) / 1000);
        return diff > 0 ? diff : 0;
    }
    return undefined;
}

/** Read a non-empty string off the merged endpoint config. */
export function readConfigString(
    config: Record<string, unknown>,
    key: string
): string | null {
    const v = config[key];
    return typeof v === 'string' && v.length > 0 ? v : null;
}

/** What Http offers its takers. */
export interface HttpContract
    extends Pick<
        Http,
        | 'outboundFetch'
        | 'setDnsLookupForTests'
        | 'setFetchForTests'
        | 'resolveCheckedAddress'
        | 'resolvePublicHost'
        | 'assertPublicHost'
        | 'withPublicFetch'
        | 'postJsonWithTimeout'
        | 'postRawWithTimeout'
    > {}

@Injectable()
export class Http implements HttpContract {
    private lookupAll: DnsLookupAll = defaultLookupAll;

    private fetchImpl: FetchLike = defaultFetch;

    /** The fetch every outbound delivery uses. It comes from the same undici
     *  package as the pinned dispatchers, so the two always match. */
    readonly outboundFetch: FetchLike = (input, init) =>
        this.fetchImpl(input, init);

    constructor(
        private readonly egress: EgressPolicy,
        private readonly breaker: HttpBreaker
    ) {}

    setDnsLookupForTests(impl: DnsLookupAll | null): void {
        this.lookupAll = impl ?? defaultLookupAll;
    }

    setFetchForTests(impl: FetchLike | null): void {
        this.fetchImpl = impl ?? defaultFetch;
    }

    /** Resolve a host once, check every answer against the egress policy and
     *  return the answer to connect to. Shared by HTTP delivery and SMTP. */
    async resolveCheckedAddress(
        rawHost: string,
        options: EgressOptions = {}
    ): Promise<ResolvedAddress> {
        // URL.hostname keeps the brackets on an IPv6 literal; strip them so the
        // literal-IP classifier below actually runs instead of failing as DNS.
        const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
        let resolved: ResolvedAddress[];
        if (host === 'localhost' || host.endsWith('.localhost')) {
            resolved = [{address: '127.0.0.1', family: 4}];
        } else if (net.isIP(host) !== 0) {
            resolved = [{address: host, family: net.isIP(host)}];
        } else {
            try {
                resolved = await this.lookupAll(host);
            } catch (err) {
                throw new Error(
                    `DNS lookup failed for ${host}: ${err instanceof Error ? err.message : String(err)}`
                );
            }
        }
        for (const r of resolved) {
            const decision = this.egress.decideEgress(host, r.address, options);
            if (!decision.allowed) {
                this.egress.logEgressDenied(host, r.address, decision.reason);
                throw new EgressDeniedError();
            }
        }
        const selected = resolved[0];
        if (!selected)
            throw new Error(`DNS lookup failed for ${host}: no records`);
        return selected;
    }

    async resolvePublicHost(
        url: string,
        dispatcherFactory: DispatcherFactory = pinnedDispatcher
    ): Promise<PublicHostResolution> {
        let host: string;
        try {
            host = new URL(url).hostname;
        } catch {
            throw new Error('invalid URL');
        }
        const selected = await this.resolveCheckedAddress(host);
        const dispatcher = dispatcherFactory(selected.address, selected.family);
        return {
            dispatcher,
            async close() {
                await dispatcher.close();
            }
        };
    }

    async assertPublicHost(url: string): Promise<void> {
        const resolution = await this.resolvePublicHost(url);
        await resolution.close();
    }

    async withPublicFetch<T>(
        url: string,
        init: RequestInit,
        useResponse: (res: Response) => Promise<T>,
        fetchFn: FetchLike = this.outboundFetch,
        dispatcherFactory: DispatcherFactory = pinnedDispatcher
    ): Promise<T> {
        const resolution = await this.resolvePublicHost(url, dispatcherFactory);
        try {
            const res = await fetchFn(url, {
                ...init,
                dispatcher: resolution.dispatcher
            } as FetchInitWithDispatcher);
            return await useResponse(res);
        } finally {
            await resolution.close();
        }
    }

    /** POST JSON with timeout + per-(host, org) circuit breaker.
     *  SSRF-guarded: rejects loopback / link-local / RFC1918 / ULA targets
     *  unless the operator lists them in FM_DELIVERY_PRIVATE_ALLOWLIST. */
    async postJsonWithTimeout(
        url: string,
        body: unknown,
        options: HttpPostOptions
    ): Promise<HttpPostResult | {error: string}> {
        return this.postRawWithTimeout({
            url,
            body: JSON.stringify(body),
            headers: options.headers ?? {'content-type': 'application/json'},
            timeoutMs: options.timeoutMs,
            organizationId: options.organizationId
        });
    }

    /** POST pre-serialized bytes with the same guard/breaker path as JSON posts.
     *  Signed webhook uses this so the HMAC covers the exact body sent. */
    async postRawWithTimeout(
        input: HttpPostRequest
    ): Promise<HttpPostResult | {error: string; code?: string}> {
        const host = hostOf(input.url);
        const scope = {host, organizationId: input.organizationId};
        const decision = this.breaker.beforeRequest(scope);
        if (!decision.allow) {
            return {error: decision.reason ?? `CircuitOpen: ${host}`};
        }

        const effectiveTimeout =
            input.timeoutMs ?? envInt('FM_DELIVERY_HTTP_TIMEOUT_MS', 10_000);
        const snippetMax = envInt('FM_DELIVERY_ERROR_SNIPPET_MAX', 500);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), effectiveTimeout);
        try {
            return await this.withPublicFetch(
                input.url,
                {
                    method: 'POST',
                    headers: input.headers,
                    body: input.body,
                    redirect: 'error',
                    signal: controller.signal
                },
                async (res) => {
                    const text = await res.text().catch((err: unknown) => {
                        if (isResponseTooLarge(err)) {
                            incrementCounter(
                                'delivery_response_truncated_total'
                            );
                        }
                        return '';
                    });
                    const responseHeaders: Record<string, string> = {};
                    res.headers.forEach((value, key) => {
                        responseHeaders[key.toLowerCase()] = value;
                    });
                    // 5xx counts as upstream failure for the breaker; 4xx is caller-owned.
                    if (res.ok || res.status < 500) {
                        this.breaker.onSuccess(scope);
                    } else {
                        this.breaker.onFailure(scope);
                    }
                    return {
                        ok: res.ok,
                        status: res.status,
                        bodyText: text,
                        bodySnippet: text.slice(0, snippetMax),
                        headers: responseHeaders
                    };
                },
                this.outboundFetch,
                cappedPinnedDispatcher
            );
        } catch (err) {
            this.breaker.onFailure(scope);
            return {
                error: err instanceof Error ? err.message : String(err),
                ...(err instanceof EgressDeniedError ? {code: err.code} : {})
            };
        } finally {
            clearTimeout(timeout);
        }
    }
}

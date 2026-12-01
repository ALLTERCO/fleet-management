import {Injectable} from '@nestjs/common';
import {grafanaAuthProxyHeaders} from '@platform/config/utils/configGrafanaApi.util';
import {incrementCounter} from '@platform/observability/Observability';
import {reportHandledPeerError} from '@platform/shared/services/faultGuard';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';

import {PLACES_METRIC} from '../../../types/placesDashboardsMetrics.types';
import {methodCanCarryBody} from '../../../utils/placesDashboardsGrafanaProxyHandler.util';

import type express from 'express';
import type {GrafanaProxyConfig} from '../../../types/placesDashboardsGrafanaProxyHandler.types';

const SKIP_REQUEST_PREFIXES = ['x-webauth-', 'x-fm-'];

/** What the Grafana routes call to proxy one request to Grafana. */
interface GrafanaProxyHandlerContract {
    proxyGrafanaRequest(
        req: express.Request,
        res: express.Response,
        upstreamUrl: string,
        cfg: GrafanaProxyConfig
    ): Promise<void>;
}

/** Proxies one signed-in request to Grafana with a timeout and a body cap. */
@Injectable()
export class GrafanaProxyHandler implements GrafanaProxyHandlerContract {
    // Framing headers break clients on truncation; set-cookie would leak Grafana sessions
    private static readonly SKIP_UPSTREAM_HEADERS = new Set([
        'content-length',
        'transfer-encoding',
        'content-encoding',
        'set-cookie'
    ]);

    // Drop FM credentials and inbound x-webauth-*/x-fm-* so browsers cannot spoof Grafana
    private static readonly SKIP_REQUEST_HEADERS = new Set([
        'connection',
        'origin',
        'referer',
        'cookie',
        'authorization',
        'host'
    ]);

    private readonly logger = getLogger('grafana-proxy');

    public async proxyGrafanaRequest(
        req: express.Request,
        res: express.Response,
        upstreamUrl: string,
        cfg: GrafanaProxyConfig
    ) {
        incrementCounter(PLACES_METRIC.grafanaProxyRequests);
        const abortCtl = new AbortController();
        const timer = setTimeout(() => abortCtl.abort(), cfg.timeoutMs);
        const body = GrafanaProxyHandler.requestBody(req);

        try {
            const rr = await fetch(upstreamUrl, {
                method: req.method,
                headers: GrafanaProxyHandler.buildUpstreamHeaders(
                    req.headers,
                    cfg
                ),
                body,
                signal: abortCtl.signal
            });
            GrafanaProxyHandler.copyResponseHeaders(rr, res);
            res.status(rr.status);
            await this.streamBodyWithCap(
                rr,
                res,
                abortCtl,
                cfg.maxBytes,
                upstreamUrl
            );
        } catch (e: unknown) {
            this.endFailedProxy(e, res, abortCtl, upstreamUrl, cfg);
        } finally {
            clearTimeout(timer);
        }
    }

    /** Ends res for a failed proxy: 504 on our timeout, 502 otherwise, or destroys a started body. */
    private endFailedProxy(
        e: unknown,
        res: express.Response,
        abortCtl: AbortController,
        upstreamUrl: string,
        cfg: GrafanaProxyConfig
    ) {
        const isAbort = (e as Error | null)?.name === 'AbortError';
        const ourTimeout = abortCtl.signal.aborted;
        if (isAbort && ourTimeout) {
            this.logger.warn(
                'Grafana proxy timeout (%dms) for %s',
                cfg.timeoutMs,
                upstreamUrl
            );
            if (!res.headersSent) res.status(504).end();
            else res.destroy();
            return;
        }
        if (isAbort) {
            this.logger.warn(
                'Grafana upstream aborted mid-stream for %s',
                upstreamUrl
            );
            if (!res.headersSent) res.status(502).end();
            else res.destroy();
            return;
        }
        this.logger.error('Grafana proxy error for %s', upstreamUrl, {err: e});
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
    }

    private async streamBodyWithCap(
        upstream: Response,
        res: express.Response,
        _abortCtl: AbortController,
        maxBytes: number,
        fUrl: string
    ) {
        const reader = upstream.body?.getReader();
        if (!reader) {
            res.end();
            return;
        }
        const exceeded = await this.writeChunksWithCap(reader, res, maxBytes);
        reader.releaseLock();
        if (exceeded) {
            await this.cancelOversizedBody(upstream, maxBytes, fUrl);
        }
        res.end();
    }

    /** Writes the upstream chunks to res; true when the body went over maxBytes. */
    private async writeChunksWithCap(
        reader: ReadableStreamDefaultReader<Uint8Array>,
        res: express.Response,
        maxBytes: number
    ): Promise<boolean> {
        let bytesWritten = 0;
        let exceeded = false;
        // A write to a closed socket emits 'error' on res; with no listener the process crashes
        let clientGone = false;
        res.on('error', (err) => {
            clientGone = true;
            reportHandledPeerError('grafana-client', err);
        });
        try {
            for await (const chunk of GrafanaProxyHandler.readChunks(reader)) {
                if (clientGone || res.destroyed) break;
                bytesWritten += chunk.byteLength ?? chunk.length ?? 0;
                if (bytesWritten > maxBytes) {
                    exceeded = true;
                    break;
                }
                res.write(chunk);
            }
        } catch (e: unknown) {
            // Propagate any mid-stream failure; otherwise 200 + truncated body.
            reader.releaseLock();
            throw e;
        }
        return exceeded;
    }

    private async cancelOversizedBody(
        upstream: Response,
        maxBytes: number,
        fUrl: string
    ) {
        this.logger.warn(
            'Grafana response exceeded max size %d for %s, truncating',
            maxBytes,
            fUrl
        );
        if (upstream.body) {
            await bestEffort(
                'stream-cancel.grafana-proxy',
                upstream.body.cancel()
            );
        }
    }

    private static async *readChunks(
        reader: ReadableStreamDefaultReader<Uint8Array>
    ) {
        let readResult = await reader.read();
        while (!readResult.done) {
            yield readResult.value;
            readResult = await reader.read();
        }
    }

    private static isSkippedRequestHeader(name: string): boolean {
        if (GrafanaProxyHandler.SKIP_REQUEST_HEADERS.has(name)) return true;
        return SKIP_REQUEST_PREFIXES.some((prefix) => name.startsWith(prefix));
    }

    private static buildUpstreamHeaders(
        reqHeaders: express.Request['headers'],
        cfg: GrafanaProxyConfig
    ): Record<string, string> {
        const out: Record<string, string> = {};
        for (const k of Object.keys(reqHeaders)) {
            if (!GrafanaProxyHandler.isSkippedRequestHeader(k.toLowerCase()))
                out[k] = reqHeaders[k] as string;
        }
        if (cfg.proxySecret) out['x-fm-grafana-proxy-secret'] = cfg.proxySecret;
        if (cfg.user?.username) {
            Object.assign(out, grafanaAuthProxyHeaders(cfg.user));
            if (cfg.user.organizationId) {
                out['x-fm-organization-id'] = cfg.user.organizationId;
            }
        }
        return out;
    }

    private static copyResponseHeaders(
        upstream: Response,
        res: express.Response
    ) {
        upstream.headers.forEach((val, key) => {
            const lower = key.toLowerCase();
            if (lower.includes('frame')) return;
            if (GrafanaProxyHandler.SKIP_UPSTREAM_HEADERS.has(lower)) return;
            res.appendHeader(key, val);
        });
        // Floor only: an upstream policy is never replaced.
        if (!res.hasHeader('x-content-type-options')) {
            res.setHeader('X-Content-Type-Options', 'nosniff');
        }
        if (!res.hasHeader('referrer-policy')) {
            res.setHeader('Referrer-Policy', 'no-referrer');
        }
    }

    private static requestBody(req: express.Request): string | undefined {
        if (!methodCanCarryBody(req.method)) return undefined;
        if (req.body === undefined) return undefined;
        if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
        if (typeof req.body === 'string') return req.body;
        return JSON.stringify(req.body);
    }
}

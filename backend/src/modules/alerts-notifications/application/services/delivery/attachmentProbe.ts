// Parallel reachability probe for preview. URL → HEAD request, assetId
// → DB metadata lookup. Surfaces broken references in the editor rather
// than at first send.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import {runBoundedParallel} from '../../../../../platform/shared/services/runBoundedParallel';
import {Http} from './adapters/_http';
import {getAssetMetadata} from './emailAssets';

import type {EmailAttachment} from '../../../../../types/api/_shared';

const PROBE_TIMEOUT_MS = envInt(
    'FM_EMAIL_ATTACHMENT_PROBE_TIMEOUT_MS',
    5_000,
    500
);

type AssetMetadataFn = (
    orgId: string,
    id: number
) => Promise<{id: number} | undefined>;

type FetchLike = typeof fetch;

export interface ProbedAttachment extends EmailAttachment {
    reachable: boolean;
    error?: string;
}

// Concurrency: cap HEAD/DB probes so 50 attachments in one preview do not
// fire 50 parallel network calls.
const PROBE_CONCURRENCY = 5;

/** What AttachmentProbe offers its takers. */
export interface AttachmentProbeContract
    extends Pick<
        AttachmentProbe,
        | 'setAssetMetadataForTests'
        | 'setProbeFetchForTests'
        | 'probeAttachments'
    > {}

@Injectable()
export class AttachmentProbe implements AttachmentProbeContract {
    private _getAssetMetadata: AssetMetadataFn | undefined;

    private _fetchImpl: FetchLike;

    constructor(private readonly http: Http) {
        this._fetchImpl = this.http.outboundFetch;
    }

    private async getAssetMetadataImpl(): Promise<AssetMetadataFn> {
        return this._getAssetMetadata ?? getAssetMetadata;
    }

    setAssetMetadataForTests(impl: AssetMetadataFn | null): void {
        this._getAssetMetadata = impl ?? undefined;
    }

    setProbeFetchForTests(impl: FetchLike | null): void {
        this._fetchImpl = impl ?? this.http.outboundFetch;
    }

    private async probeUrl(
        a: EmailAttachment & {url: string}
    ): Promise<ProbedAttachment> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
        try {
            return await this.http.withPublicFetch(
                a.url,
                {
                    method: 'HEAD',
                    signal: controller.signal,
                    headers: {accept: '*/*'},
                    redirect: 'error'
                },
                async (res) =>
                    res.ok
                        ? {...a, reachable: true}
                        : {...a, reachable: false, error: `HTTP ${res.status}`},
                this._fetchImpl
            );
        } catch (err) {
            return {
                ...a,
                reachable: false,
                error: err instanceof Error ? err.message : String(err)
            };
        } finally {
            clearTimeout(timer);
        }
    }

    private async probeAsset(
        a: EmailAttachment & {assetId: number},
        organizationId: string
    ): Promise<ProbedAttachment> {
        try {
            const md = await (await this.getAssetMetadataImpl())(
                organizationId,
                a.assetId
            );
            if (!md) {
                return {...a, reachable: false, error: 'asset not found'};
            }
            return {...a, reachable: true};
        } catch (err) {
            return {
                ...a,
                reachable: false,
                error: err instanceof Error ? err.message : String(err)
            };
        }
    }

    async probeAttachments(
        list: EmailAttachment[],
        organizationId: string
    ): Promise<ProbedAttachment[]> {
        if (list.length === 0) return [];
        const settled = await runBoundedParallel({
            tasks: list,
            run: (a) =>
                a.assetId
                    ? this.probeAsset(
                          a as EmailAttachment & {assetId: number},
                          organizationId
                      )
                    : this.probeUrl(a as EmailAttachment & {url: string}),
            concurrency: PROBE_CONCURRENCY,
            perTaskTimeoutMs: PROBE_TIMEOUT_MS * 2,
            label: 'attachment-probe'
        });
        return settled.map((r, i) => {
            if (r.status === 'fulfilled') return r.value;
            return {
                ...list[i],
                reachable: false,
                error:
                    r.reason instanceof Error
                        ? r.reason.message
                        : String(r.reason)
            };
        });
    }
}

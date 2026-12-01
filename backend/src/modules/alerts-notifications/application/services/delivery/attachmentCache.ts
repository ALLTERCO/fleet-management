// Byte cache for fetched email attachments. Callers provide already-scoped
// keys (for example org + URL, or org + asset id). Bounded by total bytes,
// evicts LRU.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';

const MAX_BYTES = envInt(
    'FM_EMAIL_ATTACHMENT_CACHE_MAX_BYTES',
    50 * 1024 * 1024,
    0
);
const TTL_MS = envInt('FM_EMAIL_ATTACHMENT_CACHE_TTL_MS', 10 * 60_000, 1_000);

interface Entry {
    content: Buffer;
    expiresAt: number;
}

function now(): number {
    return Date.now();
}

/** What AttachmentCache offers its takers. */
export interface AttachmentCacheContract
    extends Pick<
        AttachmentCache,
        | 'getAttachmentCacheEntry'
        | 'setAttachmentCacheEntry'
        | 'clearAttachmentCache'
        | 'attachmentCacheStatsForTests'
    > {}

@Injectable()
export class AttachmentCache implements AttachmentCacheContract {
    private readonly store = new Map<string, Entry>();

    private totalBytes = 0;

    getAttachmentCacheEntry(url: string): Buffer | undefined {
        if (MAX_BYTES === 0) return undefined;
        const hit = this.store.get(url);
        if (!hit) return undefined;
        if (hit.expiresAt <= now()) {
            this.store.delete(url);
            this.totalBytes -= hit.content.byteLength;
            return undefined;
        }
        // Refresh LRU position — Map iteration order = insertion order.
        this.store.delete(url);
        this.store.set(url, hit);
        return hit.content;
    }

    setAttachmentCacheEntry(url: string, content: Buffer): void {
        if (MAX_BYTES === 0) return;
        if (content.byteLength > MAX_BYTES) return; // single item larger than cap
        const existing = this.store.get(url);
        if (existing) {
            this.totalBytes -= existing.content.byteLength;
            this.store.delete(url);
        }
        while (this.totalBytes + content.byteLength > MAX_BYTES) {
            const oldest = this.store.keys().next().value;
            if (oldest === undefined) break;
            const ev = this.store.get(oldest);
            if (ev) this.totalBytes -= ev.content.byteLength;
            this.store.delete(oldest);
        }
        this.store.set(url, {content, expiresAt: now() + TTL_MS});
        this.totalBytes += content.byteLength;
    }

    clearAttachmentCache(): void {
        this.store.clear();
        this.totalBytes = 0;
    }

    attachmentCacheStatsForTests(): {
        entries: number;
        bytes: number;
    } {
        return {entries: this.store.size, bytes: this.totalBytes};
    }
}

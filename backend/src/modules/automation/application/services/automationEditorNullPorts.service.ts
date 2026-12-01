import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';

import type {
    NodeRedEditorSessionPort,
    NodeRedEditorSessionRecord
} from '@platform/redis/ports';

interface NullEditorSessionEntry {
    record: NodeRedEditorSessionRecord;
    expiresAt: number;
}

/** What AutomationEditorNullPortsService offers its takers. */
interface NodeRedEditorNullPortsContract
    extends Pick<
        AutomationEditorNullPortsService,
        'NULL_EDITOR_SESSION_MAX' | 'nullNodeRedEditorSessions'
    > {}

@Injectable()
export class AutomationEditorNullPortsService
    implements NodeRedEditorNullPortsContract
{
    private readonly nullEditorSessions = new Map<
        string,
        NullEditorSessionEntry
    >();
    private readonly nullEditorSessionsByUser = new Map<string, Set<string>>();
    readonly NULL_EDITOR_SESSION_MAX = 10_000;
    readonly nullNodeRedEditorSessions: NodeRedEditorSessionPort = {
        put: async ({key, record, ttlMs, perUserMax}) => {
            const now = Date.now();
            this.reserveEditorSessionSlot(key, now);
            this.nullEditorSessions.set(key, {record, expiresAt: now + ttlMs});
            const keys =
                this.nullEditorSessionsByUser.get(record.userId) ?? new Set();
            keys.add(key);
            this.nullEditorSessionsByUser.set(record.userId, keys);
            this.trimUserEditorSessions(record.userId, perUserMax);
        },
        get: async (key) => {
            return this.liveEditorSession(key)?.record ?? null;
        },
        delete: async (key) => {
            const entry = this.nullEditorSessions.get(key);
            if (entry) this.forgetEditorSession(key, entry.record.userId);
        },
        deleteForUser: async (userId) => {
            const keys = [...(this.nullEditorSessionsByUser.get(userId) ?? [])];
            for (const key of keys) this.forgetEditorSession(key, userId);
            return keys.length;
        }
    };
    private forgetEditorSession(key: string, userId: string): void {
        this.nullEditorSessions.delete(key);
        const keys = this.nullEditorSessionsByUser.get(userId);
        keys?.delete(key);
        if (keys?.size === 0) this.nullEditorSessionsByUser.delete(userId);
    }
    private liveEditorSession(key: string): NullEditorSessionEntry | undefined {
        const entry = this.nullEditorSessions.get(key);
        if (!entry) return undefined;
        if (entry.expiresAt > Date.now()) return entry;
        this.forgetEditorSession(key, entry.record.userId);
        return undefined;
    }
    private sweepEditorSessions(now: number): void {
        for (const [key, entry] of this.nullEditorSessions) {
            if (entry.expiresAt <= now)
                this.forgetEditorSession(key, entry.record.userId);
        }
    }
    private reserveEditorSessionSlot(key: string, now: number): void {
        if (this.nullEditorSessions.has(key)) return;
        if (this.nullEditorSessions.size < this.NULL_EDITOR_SESSION_MAX) return;
        this.sweepEditorSessions(now);
        if (this.nullEditorSessions.size >= this.NULL_EDITOR_SESSION_MAX) {
            throw new Error('Node-RED editor session capacity reached');
        }
    }
    private trimUserEditorSessions(userId: string, keep: number): void {
        const keys = [...(this.nullEditorSessionsByUser.get(userId) ?? [])];
        const excess = keys.length - keep;
        if (excess <= 0) return;
        const createdAt = (key: string) =>
            this.nullEditorSessions.get(key)?.record.createdAt ?? 0;
        keys.sort((a, b) => createdAt(a) - createdAt(b));
        for (const key of keys.slice(0, excess))
            this.forgetEditorSession(key, userId);
    }

    constructor(parts: NullPortParts) {
        parts.register({
            NULL_EDITOR_SESSION_MAX: this.NULL_EDITOR_SESSION_MAX,
            nullNodeRedEditorSessions: this.nullNodeRedEditorSessions
        });
    }
}

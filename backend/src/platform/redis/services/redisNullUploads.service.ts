import {Injectable} from '@nestjs/common';

import {sweepExpiredMap} from '../utils/redisSweepExpired.util';
import {NullPortParts} from './redisNullParts.service';
import {uploadQuotaKeys} from './redisUploadQuota.service';

import type {
    ExportOwnershipPort,
    UploadQuotaPort,
    UploadSessionPort
} from '../ports';

/** What NullUploadPorts offers its takers. */
export interface NullUploadPortsContract
    extends Pick<
        NullUploadPorts,
        | 'nullUploadQuota'
        | 'nullExportOwnership'
        | 'nullUploadTickets'
        | 'nullUploadSessions'
    > {}

@Injectable()
export class NullUploadPorts implements NullUploadPortsContract {
    // uploadQuotaKeys is shared with Redis so both adapters name the same entries.
    private readonly nullQuotaEntries = new Map<string, Map<string, number>>();
    readonly nullUploadQuota: UploadQuotaPort = {
        acquire: async (input) => {
            const keys = uploadQuotaKeys(input);
            const user = this.nullQuotaLive(keys.user, input.nowMs);
            if (input.maxUserSessions && user.size >= input.maxUserSessions) {
                return {
                    ok: false,
                    reason: 'user_sessions',
                    retryAfterMs: Math.max(
                        0,
                        this.nullQuotaOldest(user, input.nowMs) - input.nowMs
                    )
                };
            }
            const org = keys.org
                ? this.nullQuotaLive(keys.org, input.nowMs)
                : null;
            if (org && input.maxOrgBytes) {
                let total = 0;
                for (const member of org.keys()) {
                    total += Number(member.slice(member.indexOf('|') + 1));
                }
                if (total + input.bytes > input.maxOrgBytes) {
                    return {
                        ok: false,
                        reason: 'org_bytes',
                        retryAfterMs: Math.max(
                            0,
                            this.nullQuotaOldest(org, input.nowMs) - input.nowMs
                        )
                    };
                }
            }
            user.set(input.sessionId, input.expiresAtMs);
            org?.set(`${input.sessionId}|${input.bytes}`, input.expiresAtMs);
            return {ok: true};
        },
        extend: async (scope, sessionId, bytes, expiresAtMs) => {
            const keys = uploadQuotaKeys(scope);
            const user = this.nullQuotaEntries.get(keys.user);
            if (user?.has(sessionId)) user.set(sessionId, expiresAtMs);
            const org = keys.org
                ? this.nullQuotaEntries.get(keys.org)
                : undefined;
            const member = `${sessionId}|${bytes}`;
            if (org?.has(member)) org.set(member, expiresAtMs);
        },
        release: async (scope, sessionId, bytes) => {
            const keys = uploadQuotaKeys(scope);
            this.nullQuotaEntries.get(keys.user)?.delete(sessionId);
            if (keys.org) {
                this.nullQuotaEntries
                    .get(keys.org)
                    ?.delete(`${sessionId}|${bytes}`);
            }
        }
    };
    private nullQuotaLive(key: string, nowMs: number): Map<string, number> {
        const entries =
            this.nullQuotaEntries.get(key) ?? new Map<string, number>();
        for (const [member, expiresAt] of entries) {
            if (expiresAt <= nowMs) entries.delete(member);
        }
        this.nullQuotaEntries.set(key, entries);
        return entries;
    }
    private nullQuotaOldest(entries: Map<string, number>, fallback: number) {
        let oldest = Number.POSITIVE_INFINITY;
        for (const expiresAt of entries.values()) {
            oldest = Math.min(oldest, expiresAt);
        }
        return Number.isFinite(oldest) ? oldest : fallback;
    }
    private readonly nullExportOwners = new Map<
        string,
        {userId: string; expiresAt: number}
    >();
    private readonly nullUploadTicketStore = new Map<
        string,
        {value: string; expiresAt: number}
    >();
    private readonly nullUploadSessionStore = new Map<
        string,
        {value: string; expiresAt: number}
    >();
    readonly nullExportOwnership: ExportOwnershipPort = {
        set: async (filename, userId, ttlSec) => {
            const now = Date.now();
            sweepExpiredMap(this.nullExportOwners, now);
            this.nullExportOwners.set(filename, {
                userId,
                expiresAt: now + ttlSec * 1000
            });
        },
        get: async (filename) => {
            const entry = this.nullExportOwners.get(filename);
            if (!entry) return null;
            if (entry.expiresAt <= Date.now()) {
                this.nullExportOwners.delete(filename);
                return null;
            }
            return entry.userId;
        },
        delete: async (filename) => {
            this.nullExportOwners.delete(filename);
        }
    };
    readonly nullUploadTickets: import('../ports').UploadTicketPort = {
        set: async (token, value, ttlSec) => {
            const now = Date.now();
            sweepExpiredMap(this.nullUploadTicketStore, now);
            this.nullUploadTicketStore.set(token, {
                value,
                expiresAt: now + ttlSec * 1000
            });
        },
        consume: async (token) => {
            const entry = this.nullUploadTicketStore.get(token);
            if (!entry) return null;
            this.nullUploadTicketStore.delete(token);
            if (entry.expiresAt <= Date.now()) return null;
            return entry.value;
        }
    };
    readonly nullUploadSessions: UploadSessionPort = {
        set: async (sessionId, value, ttlSec) => {
            const now = Date.now();
            sweepExpiredMap(this.nullUploadSessionStore, now);
            this.nullUploadSessionStore.set(sessionId, {
                value,
                expiresAt: now + ttlSec * 1000
            });
        },
        get: async (sessionId) => {
            const entry = this.nullUploadSessionStore.get(sessionId);
            if (!entry) return null;
            if (entry.expiresAt <= Date.now()) {
                this.nullUploadSessionStore.delete(sessionId);
                return null;
            }
            return entry.value;
        },
        delete: async (sessionId) => {
            this.nullUploadSessionStore.delete(sessionId);
        }
    };

    constructor(parts: NullPortParts) {
        parts.register({
            nullUploadQuota: this.nullUploadQuota,
            nullExportOwnership: this.nullExportOwnership,
            nullUploadTickets: this.nullUploadTickets,
            nullUploadSessions: this.nullUploadSessions
        });
    }
}

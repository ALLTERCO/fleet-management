// Runtime-mutable signing keys + SCIM toggle (runtime → env → empty).

import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {
    envBool,
    envInt,
    envStr
} from '../../../../../platform/config/envReader';
import {queryRows} from '../../../../../platform/database/PostgresProvider';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';

interface RuntimeState {
    grantSigningKey?: string;
    grantSigningKeyPrevious?: string;
    gdprSigningKey?: string;
    gdprSigningKeyPrevious?: string;
    scimEnabled?: boolean;
    rotatedAt?: string;
    envHash?: string;
}

const ROW_KEY = 'zitadel-runtime';

function cacheTtlMs(): number {
    return envInt('FM_RUNTIME_KEYS_CACHE_TTL_MS', 30_000);
}

function envSigningHash(): string {
    const blob = `${envStr('FM_ZITADEL_GRANT_SIGNING_KEY', '')}|${envStr('FM_ZITADEL_GDPR_SIGNING_KEY', '')}`;
    return createHash('sha256').update(blob).digest('hex');
}

// Project to the current schema so renamed/removed fields (e.g. legacy
// actionSigningKey) don't survive round-trips through writeState's spread.
function pickKnown(value: unknown): RuntimeState {
    if (!value || typeof value !== 'object') return {};
    const v = value as Record<string, unknown>;
    const out: RuntimeState = {};
    if (typeof v.grantSigningKey === 'string')
        out.grantSigningKey = v.grantSigningKey;
    if (typeof v.grantSigningKeyPrevious === 'string')
        out.grantSigningKeyPrevious = v.grantSigningKeyPrevious;
    if (typeof v.gdprSigningKey === 'string')
        out.gdprSigningKey = v.gdprSigningKey;
    if (typeof v.gdprSigningKeyPrevious === 'string')
        out.gdprSigningKeyPrevious = v.gdprSigningKeyPrevious;
    if (typeof v.scimEnabled === 'boolean') out.scimEnabled = v.scimEnabled;
    if (typeof v.rotatedAt === 'string') out.rotatedAt = v.rotatedAt;
    if (typeof v.envHash === 'string') out.envHash = v.envHash;
    return out;
}

interface KeyPair {
    current: string;
    previous: string;
}

/** The runtime keystore: signing keys and SCIM toggle the identity admin can change. */
export interface ZitadelRuntimeKeyStore {
    getGrantKeys(): Promise<KeyPair>;
    getGdprKeys(): Promise<KeyPair>;
    getScimEnabled(): Promise<boolean>;
    rotateKeys(next: {
        grantSigningKey: string;
        gdprSigningKey: string;
        rotatedAt: string;
    }): Promise<void>;
    clearPreviousKeys(): Promise<void>;
    setScimEnabled(enabled: boolean): Promise<void>;
    getRotatedAt(): Promise<string | null>;
}

/** The signing keys and SCIM toggle, read from the runtime row (cached) with env fallback. */
@Injectable()
export class RuntimeKeys implements ZitadelRuntimeKeyStore {
    private readonly logger = getLogger('zitadel-actions');

    private cache: {state: RuntimeState; loadedAt: number} | null = null;

    private async loadFromDb(): Promise<RuntimeState> {
        try {
            const rows = await queryRows<{value: unknown; env_hash: string}>(
                'SELECT value, env_hash FROM organization.system_runtime_config WHERE key = $1',
                [ROW_KEY]
            );
            const row = rows[0];
            if (!row) return {};
            // Env change ⇒ deploy reset; ignore stale runtime.
            if (row.env_hash !== envSigningHash()) {
                this.logger.warn(
                    'runtime keystore env-hash mismatch — env changed since last UI rotation, ignoring runtime values'
                );
                return {};
            }
            return pickKnown(row.value);
        } catch (err) {
            this.logger.warn(
                'runtime keystore unreadable, falling back to env',
                {
                    err
                }
            );
            return {};
        }
    }

    private async getState(): Promise<RuntimeState> {
        if (this.cache && Date.now() - this.cache.loadedAt < cacheTtlMs()) {
            return this.cache.state;
        }
        const state = await this.loadFromDb();
        this.cache = {state, loadedAt: Date.now()};
        return state;
    }

    private async writeState(state: RuntimeState): Promise<void> {
        const envHash = envSigningHash();
        await queryRows(
            `INSERT INTO organization.system_runtime_config (key, value, env_hash, updated_at)
         VALUES ($1, $2::jsonb, $3, NOW())
         ON CONFLICT (key) DO UPDATE SET
             value = EXCLUDED.value,
             env_hash = EXCLUDED.env_hash,
             updated_at = NOW()`,
            [ROW_KEY, JSON.stringify(state), envHash]
        );
        this.cache = {state, loadedAt: Date.now()};
    }

    // ── Grant-removed Action V2 keys ──────────────────────────────────────────
    public async getGrantKeys(): Promise<{
        current: string;
        previous: string;
    }> {
        const s = await this.getState();
        return {
            current:
                s.grantSigningKey ?? envStr('FM_ZITADEL_GRANT_SIGNING_KEY', ''),
            previous:
                s.grantSigningKeyPrevious ??
                envStr('FM_ZITADEL_GRANT_SIGNING_KEY_PREVIOUS', '')
        };
    }

    // ── GDPR keys ─────────────────────────────────────────────────────────────
    public async getGdprKeys(): Promise<{
        current: string;
        previous: string;
    }> {
        const s = await this.getState();
        return {
            current:
                s.gdprSigningKey ?? envStr('FM_ZITADEL_GDPR_SIGNING_KEY', ''),
            previous:
                s.gdprSigningKeyPrevious ??
                envStr('FM_ZITADEL_GDPR_SIGNING_KEY_PREVIOUS', '')
        };
    }

    // ── SCIM toggle ──────────────────────────────────────────────────────────
    public async getScimEnabled(): Promise<boolean> {
        const s = await this.getState();
        if (typeof s.scimEnabled === 'boolean') return s.scimEnabled;
        return envBool('FM_ZITADEL_SCIM_ENABLED', false);
    }

    // Snapshots prior current → previous so dual-key verify spans the replay window.
    // On first rotation after deploy the runtime state is empty (keys are
    // env-backed); fall back to env so in-flight Zitadel deliveries signed with
    // the env key still verify during the swap.
    public async rotateKeys(next: {
        grantSigningKey: string;
        gdprSigningKey: string;
        rotatedAt: string;
    }): Promise<void> {
        const current = await this.getState();
        const priorGrant =
            current.grantSigningKey ??
            envStr('FM_ZITADEL_GRANT_SIGNING_KEY', '');
        const priorGdpr =
            current.gdprSigningKey ?? envStr('FM_ZITADEL_GDPR_SIGNING_KEY', '');
        await this.writeState({
            ...current,
            grantSigningKey: next.grantSigningKey,
            grantSigningKeyPrevious: priorGrant,
            gdprSigningKey: next.gdprSigningKey,
            gdprSigningKeyPrevious: priorGdpr,
            rotatedAt: next.rotatedAt
        });
        this.logger.warn(
            'Zitadel signing keys rotated at %s — replay window keeps previous keys valid',
            next.rotatedAt
        );
    }

    // Optional cleanup after replay window expires.
    public async clearPreviousKeys(): Promise<void> {
        const current = await this.getState();
        await this.writeState({
            ...current,
            grantSigningKeyPrevious: '',
            gdprSigningKeyPrevious: ''
        });
    }

    public async setScimEnabled(enabled: boolean): Promise<void> {
        const current = await this.getState();
        await this.writeState({...current, scimEnabled: enabled});
    }

    public async getRotatedAt(): Promise<string | null> {
        return (await this.getState()).rotatedAt ?? null;
    }

    public _testReset(): void {
        this.cache = null;
    }
}

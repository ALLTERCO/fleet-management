// Thin read/write over channel secrets for OAuth consent callbacks.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {SecretCrypto} from '../../../../../platform/shared/secretCrypto';
import {type CallMethod, createLazyPgCall} from './lazyPgCall';

type JsonRecord = Record<string, unknown>;

interface SecretConfigSnapshot {
    config: JsonRecord;
    // null => no row exists; passed back unchanged for CAS write.
    expectedUpdatedAt: string | null;
}

function casRetryLimit(): number {
    return envInt('FM_ENDPOINT_SECRET_CAS_RETRIES', 5);
}

function isRecord(v: unknown): v is JsonRecord {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** What the OAuth callback route and the legacy header mover take from the endpoint secret store. */
export interface EndpointSecretStoreContract
    extends Pick<
        EndpointSecretStore,
        'aad' | 'readConfig' | 'readClientSecret' | 'writeRefreshToken'
    > {}

@Injectable()
export class EndpointSecretStore implements EndpointSecretStoreContract {
    private readonly lazyPg = createLazyPgCall();

    private readonly pgCall: CallMethod = (name, params) =>
        this.lazyPg.pgCall(name, params);

    public constructor(private readonly secretCrypto: SecretCrypto) {}

    /** Test seam: inject a fake DB call; null restores the real one. */
    public setCallMethodForTests(impl: CallMethod | null): void {
        this.lazyPg.setForTests(impl);
    }

    // Legacy AAD string is stable so existing encrypted secrets still decrypt.
    public aad(endpointId: number): string {
        return `integration_endpoint_secrets:endpoint:${endpointId}`;
    }

    private async readSecretSnapshot(
        endpointId: number
    ): Promise<SecretConfigSnapshot> {
        const res = await this.pgCall('notifications.fn_channel_secret_get', {
            p_endpoint_id: endpointId
        });
        const row = res?.rows?.[0] as
            | {encrypted_payload?: string; updated_at?: string | Date | null}
            | undefined;
        if (!row) return {config: {}, expectedUpdatedAt: null};

        const ts = row.updated_at;
        const expectedUpdatedAt =
            ts == null
                ? null
                : ts instanceof Date
                  ? ts.toISOString()
                  : String(ts);
        if (!row.encrypted_payload) return {config: {}, expectedUpdatedAt};

        const decoded = this.secretCrypto.decryptJsonSecret<JsonRecord>(
            row.encrypted_payload,
            {
                additionalData: this.aad(endpointId)
            }
        );
        const config = isRecord(decoded) ? decoded : {};
        return {config, expectedUpdatedAt};
    }

    public async readConfig(endpointId: number): Promise<JsonRecord> {
        return (await this.readSecretSnapshot(endpointId)).config;
    }

    // CAS write: returns true on success, false on optimistic-lock failure.
    private async casWrite(
        endpointId: number,
        secretConfig: JsonRecord,
        expectedUpdatedAt: string | null
    ): Promise<boolean> {
        const hasSecrets = Object.keys(secretConfig).length > 0;
        const res = await this.pgCall('notifications.fn_channel_secret_set', {
            p_endpoint_id: endpointId,
            p_encrypted_payload: hasSecrets
                ? this.secretCrypto.encryptJsonSecret(secretConfig, {
                      additionalData: this.aad(endpointId)
                  })
                : null,
            p_expected_updated_at: expectedUpdatedAt
        });
        const row = res?.rows?.[0] as
            | {fn_channel_secret_set?: boolean}
            | undefined;
        return row?.fn_channel_secret_set === true;
    }

    public async readClientSecret(
        endpointId: number
    ): Promise<string | undefined> {
        const secrets = await this.readConfig(endpointId);
        const auth = secrets.auth;
        if (!isRecord(auth)) return undefined;
        return typeof auth.clientSecret === 'string'
            ? auth.clientSecret
            : undefined;
    }

    // CAS read-modify-write; retries up to FM_ENDPOINT_SECRET_CAS_RETRIES.
    public async writeRefreshToken(
        endpointId: number,
        refreshToken: string
    ): Promise<void> {
        const maxAttempts = casRetryLimit();
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const snapshot = await this.readSecretSnapshot(endpointId);
            const auth = isRecord(snapshot.config.auth)
                ? {...snapshot.config.auth}
                : {};
            auth.refreshToken = refreshToken;
            const next = {...snapshot.config, auth};
            const ok = await this.casWrite(
                endpointId,
                next,
                snapshot.expectedUpdatedAt
            );
            if (ok) return;
        }
        throw RpcError.Unavailable(
            'endpoint-secret-store',
            `CAS retry budget exhausted after ${maxAttempts} attempts for endpoint ${endpointId}`
        );
    }
}

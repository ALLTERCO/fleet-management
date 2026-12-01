import {Injectable} from '@nestjs/common';
import {withQueryTransaction} from '@platform/database/PostgresProvider';
import {SecretCrypto} from '@platform/shared/secretCrypto';

const DIGEST = /^[a-f0-9]{64}$/i;

interface DigestRow {
    id: string;
    tenant_id: string;
    device_id: string;
    ha1_hex?: string;
    ha1_old_hex?: string | null;
    ha1_new_hex?: string | null;
}

/** What CredentialDigestCrypto offers its takers. */
interface CredentialDigestCryptoContract
    extends Pick<
        CredentialDigestCrypto,
        | 'encryptCredentialDigest'
        | 'decryptCredentialDigest'
        | 'backfillCredentialDigests'
    > {}

/** Encrypts, decrypts and boot-backfills the credential digests kept in the database. */
@Injectable()
export class CredentialDigestCrypto implements CredentialDigestCryptoContract {
    public constructor(private readonly secretCrypto: SecretCrypto) {}

    private aad(tenantId: string, deviceId: string): string {
        return JSON.stringify(['credential_digest', tenantId, deviceId]);
    }

    public encryptCredentialDigest(
        digest: string,
        tenantId: string,
        deviceId: string
    ): string {
        if (!DIGEST.test(digest)) throw new Error('Invalid credential digest');
        return this.secretCrypto.encryptStringSecret(digest, {
            additionalData: this.aad(tenantId, deviceId)
        });
    }

    public decryptCredentialDigest(
        ciphertext: string,
        tenantId: string,
        deviceId: string
    ): string {
        try {
            const digest = this.secretCrypto.decryptStringSecret(ciphertext, {
                additionalData: this.aad(tenantId, deviceId),
                requireBinding: true
            });
            if (!DIGEST.test(digest)) throw new Error('Invalid digest');
            return digest;
        } catch {
            throw new Error('Credential digest decryption failed');
        }
    }

    // Boot must finish this before any credential writes or device dispatch.
    public async backfillCredentialDigests(): Promise<void> {
        try {
            await this.backfillDigests();
        } catch (error) {
            // PostgreSQL error detail can include an old plaintext row
            throw Object.assign(
                new Error('Credential digest backfill failed'),
                {
                    code:
                        typeof error === 'object' &&
                        error !== null &&
                        'code' in error &&
                        typeof error.code === 'string' &&
                        /^[0-9A-Z]{5}$/.test(error.code)
                            ? error.code
                            : 'FM_CREDENTIAL_DIGEST_BACKFILL_FAILED'
                }
            );
        }
    }

    private async backfillDigests(): Promise<void> {
        const tables = [
            {name: 'device_credentials', idType: 'uuid', columns: ['ha1_hex']},
            {
                name: 'credential_pushes',
                idType: 'bigint',
                columns: ['ha1_old_hex', 'ha1_new_hex']
            }
        ] as const;
        for (const table of tables) {
            let cursor: string | null = null;
            for (;;) {
                const lastId = await withQueryTransaction(async (client) => {
                    const rows = await client.query<DigestRow>(
                        `SELECT id::text, tenant_id, device_id, ${table.columns.join(', ')}
                           FROM organization.${table.name} AS source
                          WHERE ($1::${table.idType} IS NULL OR source.id > $1::${table.idType})
                          ORDER BY source.id LIMIT 100 FOR UPDATE`,
                        [cursor]
                    );
                    for (const row of rows) {
                        const values = table.columns.map((column) => {
                            const value = row[column];
                            if (value == null) return value;
                            if (DIGEST.test(value)) {
                                return this.encryptCredentialDigest(
                                    value,
                                    row.tenant_id,
                                    row.device_id
                                );
                            }
                            this.decryptCredentialDigest(
                                value,
                                row.tenant_id,
                                row.device_id
                            );
                            return value;
                        });
                        if (
                            values.every(
                                (value, index) =>
                                    value === row[table.columns[index]]
                            )
                        )
                            continue;
                        await client.query(
                            `UPDATE organization.${table.name}
                                SET ${table.columns.map((column, index) => `${column} = $${index + 2}`).join(', ')}
                              WHERE id = $1::${table.idType}`,
                            [row.id, ...values]
                        );
                    }
                    return rows.at(-1)?.id ?? null;
                });
                if (lastId === null) break;
                cursor = lastId;
            }
        }
    }
}

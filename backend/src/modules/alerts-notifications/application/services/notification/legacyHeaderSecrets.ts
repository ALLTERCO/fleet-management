// Channels saved before secret headers were split keep those header values in
// clear in the public config. Boot moves them into the encrypted secret row.

import {Injectable} from '@nestjs/common';

import * as store from '../../../../../platform/database/PostgresProvider';
import {jsonbParam} from '../../../../../platform/database/utils/databasePostgresJsonb.util';
import {SecretCrypto} from '../../../../../platform/shared/secretCrypto';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {OrganizationIntegrationConfigFacade} from '../../../../organization/public/facade/organization.integrationConfig.facade';
import {EndpointSecretStore} from '../delivery/endpointSecretStore';

import type {ChannelProvider} from '../../../../../types/api/channel';

const BATCH = 100;
// The same header test splitIntegrationConfig uses to move a value out.
const HAS_CLEAR_SECRET_HEADER = `c.provider = ANY($2::text[]) AND jsonb_path_exists(c.config,
    '$.headers[*] ? (@.secret == true && @.name.type() == "string" && @.value.type() == "string")')`;

interface LegacyChannel {
    organization_id: string;
    provider: ChannelProvider;
    config: Record<string, unknown>;
}

/** Moves clear secret channel headers into the encrypted secret row; app's startup data step runs it. */
export interface LegacyHeaderSecretsMover {
    moveLegacyChannelHeaderSecrets(): Promise<{moved: number; failed: number}>;
}

/** One-time boot mover of clear secret channel headers into the encrypted secret row. */
@Injectable()
export class LegacyHeaderSecrets implements LegacyHeaderSecretsMover {
    private readonly logger = getLogger('channel-secrets');

    public constructor(
        private readonly secrets: EndpointSecretStore,
        private readonly secretCrypto: SecretCrypto,
        private readonly integrationConfig: OrganizationIntegrationConfigFacade
    ) {}

    // Await at boot before traffic. Each channel moves in its own transaction, so
    // one unreadable secret never blocks another tenant; it retries at next boot.
    public async moveLegacyChannelHeaderSecrets(): Promise<{
        moved: number;
        failed: number;
    }> {
        const providers = [...this.integrationConfig.headerSecretProviders()];
        let moved = 0;
        let failed = 0;
        let cursor = 0;
        for (;;) {
            const batch = await store.withQueryTransaction((client) =>
                client.query<{id: number}>(
                    `SELECT c.id FROM notifications.channels c
                  WHERE c.id > $1 AND ${HAS_CLEAR_SECRET_HEADER}
                  ORDER BY c.id LIMIT ${BATCH}`,
                    [cursor, providers]
                )
            );
            if (batch.length === 0) break;
            for (const {id} of batch) {
                try {
                    if (await this.moveOne(id, providers)) moved++;
                } catch (error) {
                    failed++;
                    // Error text can carry row data; log the code only.
                    this.logger.error(
                        'Could not move clear secret headers of channel %d: %s',
                        id,
                        this.failureCode(error)
                    );
                }
            }
            cursor = batch[batch.length - 1].id;
        }
        if (moved > 0 || failed > 0) {
            this.logger.info(
                'Clear secret headers moved for %d channels, %d failed',
                moved,
                failed
            );
        }
        return {moved, failed};
    }

    private async moveOne(id: number, providers: string[]): Promise<boolean> {
        return store.withQueryTransaction(async (client) => {
            await client.query("SET LOCAL lock_timeout = '5s'");
            // Locks the channel first, as Channel.Update does, then re-checks it.
            const [channel] = await client.query<LegacyChannel>(
                `SELECT c.organization_id, c.provider, c.config
                   FROM notifications.channels c
                  WHERE c.id = $1 AND ${HAS_CLEAR_SECRET_HEADER}
                  FOR UPDATE`,
                [id, providers]
            );
            if (!channel) return false;
            const [secretRow] = await client.query<{
                encrypted_payload: string | null;
                updated_at: Date | null;
            }>(
                'SELECT encrypted_payload, updated_at FROM notifications.fn_channel_secret_get($1)',
                [id]
            );
            const additionalData = this.secrets.aad(id);
            const {secretCrypto} = this;
            const secret = secretRow?.encrypted_payload
                ? secretCrypto.decryptJsonSecret(secretRow.encrypted_payload, {
                      additionalData
                  })
                : {};
            // A stored value wins over the clear one, as it does for delivery today.
            const split = this.splitStoredOverClear(channel, secret);
            const [written] = await client.query<{ok: boolean}>(
                'SELECT notifications.fn_channel_secret_set($1, $2, $3) AS ok',
                [
                    id,
                    secretCrypto.encryptJsonSecret(split.secretConfig, {
                        additionalData
                    }),
                    secretRow?.updated_at ?? null
                ]
            );
            if (!written?.ok)
                throw new Error('Channel secret changed during move');
            await client.query(
                'SELECT 1 FROM notifications.fn_channel_update($1, $2, p_config => $3::jsonb)',
                [channel.organization_id, id, jsonbParam(split.publicConfig)]
            );
            return true;
        });
    }

    private splitStoredOverClear(channel: LegacyChannel, secret: unknown) {
        return this.integrationConfig.splitIntegrationConfig(
            channel.provider,
            this.integrationConfig.mergeIntegrationConfig(
                channel.provider,
                channel.config,
                secret
            )
        );
    }

    private failureCode(error: unknown): string {
        return typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            typeof error.code === 'string' &&
            /^[0-9A-Z]{5}$/.test(error.code)
            ? error.code
            : 'FM_CHANNEL_SECRET_MOVE_FAILED';
    }
}

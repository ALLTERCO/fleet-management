import {Injectable} from '@nestjs/common';

import * as store from '../../../../../platform/database/PostgresProvider';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';

/** What PatMeta offers its takers. */
export interface PatMetaContract extends Pick<PatMeta, 'deletePatMeta'> {}

@Injectable()
export class PatMeta implements PatMetaContract {
    private readonly logger = getLogger('zitadel-pats');

    // Runs after Zitadel already revoked the token, so a failure only leaves an unused row.
    async deletePatMeta(tokenId: string): Promise<void> {
        try {
            await store.callMethod(
                'organization.fn_service_user_token_meta_delete',
                {
                    p_token_id: tokenId
                }
            );
        } catch (error) {
            this.logger.warn(
                'Failed to delete PAT metadata for token %s',
                tokenId,
                {
                    err: error
                }
            );
        }
    }
}

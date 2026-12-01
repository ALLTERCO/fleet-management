// Mirrors deploy-given Zitadel org names into the profile table; an operator-set display_name wins.

import {Injectable} from '@nestjs/common';
import {
    fmClientOrgId,
    fmClientOrgName,
    fmPlatformOrgId,
    fmPlatformOrgName
} from '@platform/config/services/configZitadel.service';
import {callMethod} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

/** What boot calls: name the client and platform orgs from the deploy env. */
interface OrgNamesBootstrap {
    bootstrapOrgNames(): Promise<void>;
}

/** Names the client and platform orgs from the deploy env once at boot. */
@Injectable()
export class OrganizationNamesBootstrap implements OrgNamesBootstrap {
    private readonly logger = getLogger('bootstrap-org-names');

    public async bootstrapOrgNames(): Promise<void> {
        try {
            await this.applyOrgName(fmClientOrgId(), fmClientOrgName());
            await this.applyOrgName(fmPlatformOrgId(), fmPlatformOrgName());
        } catch (err) {
            // Cosmetic; never take boot down over a name backfill.
            this.logger.warn('Org-name sync failed (non-fatal)', {err});
        }
    }

    private async applyOrgName(
        id: string | undefined,
        name: string | undefined
    ): Promise<void> {
        if (!id || !name) return;
        await callMethod('organization.fn_profile_set_default_name', {
            p_id: id,
            p_display_name: name
        });
        this.logger.info(
            'Org %s named "%s" from deploy env (if unset)',
            id,
            name
        );
    }
}

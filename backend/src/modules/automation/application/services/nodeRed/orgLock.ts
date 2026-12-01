// Node-RED has no tenants: a second org reaching it would see and change the first org's flows.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {nodeRedOrgDecision} from '../../utils/automationOrgLock.util';

/** The locked organization, or undefined on an unlocked install. */
export function nodeRedLockedOrg(): string | undefined {
    return tuning.nodeRed.orgId || undefined;
}

/** What OrgLock offers its takers. */
interface OrgLockContract extends Pick<OrgLock, 'nodeRedOrgAllows'> {}

@Injectable()
export class OrgLock implements OrgLockContract {
    private readonly logger = getLogger('node-red-org-lock');

    private unlockedWarned = false;

    private warnUnlockedOnce(): void {
        if (this.unlockedWarned) return;
        this.unlockedWarned = true;
        this.logger.warn(
            'FM_NODE_RED_ORG_ID is not set; every organization can reach Node-RED. Set it on multi-organization installs.'
        );
    }

    /** May a caller from this organization reach this Node-RED? */
    nodeRedOrgAllows(callerOrg: string | undefined): boolean {
        const decision = nodeRedOrgDecision({
            callerOrg,
            lockedOrg: tuning.nodeRed.orgId
        });
        if (decision === 'unlocked') this.warnUnlockedOnce();
        return decision !== 'deny';
    }
}

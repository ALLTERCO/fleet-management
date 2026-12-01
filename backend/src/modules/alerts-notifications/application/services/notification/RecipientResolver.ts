import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {SingleFlight} from '../../../../../platform/shared/services/singleFlight';
import {
    filterUsersByNotificationPreference,
    type ResolvedPreferenceUsers,
    resolveUsersByNotificationPreference
} from './UserNotificationPreferenceFilter';

/** What the recipient resolver offers its takers: cached rule recipients, inbox recipients by preference and cache invalidation. */
export interface RecipientResolverContract {
    resolveRuleRecipientUsers(input: {
        organizationId: string;
        ruleId: number;
    }): Promise<string[]>;
    resolveInboxRecipientUsers(input: {
        organizationId: string;
        ruleId: number;
        severity: string;
    }): Promise<string[]>;
    resolveInboxRecipientUsersByMode(input: {
        organizationId: string;
        userIds: readonly string[];
        severity: string;
        txId?: number;
    }): Promise<ResolvedPreferenceUsers>;
    invalidateRuleRecipientUsers(input: {
        organizationId: string;
        ruleId: number;
    }): void;
    invalidateOrganizationRecipientUsers(organizationId: string): void;
}

/** Resolves the users a rule notifies: a bounded per-rule cache in front of a single-flight database read. */
@Injectable()
export class RecipientResolver implements RecipientResolverContract {
    private readonly recipientsByRule = new BoundedMap<string, string[]>({
        maxSize: tuning.alert.recipientsCacheMax,
        ttlMs: tuning.alert.recipientsCacheTtlMs
    });

    private readonly inflight = new SingleFlight<string, string[]>(
        'alert_recipients'
    );

    public async resolveRuleRecipientUsers(input: {
        organizationId: string;
        ruleId: number;
    }): Promise<string[]> {
        const key = cacheKey(input);
        const cached = this.recipientsByRule.get(key);
        if (cached) return cached;
        return this.inflight.run(key, async () => {
            const users = await loadRuleRecipientUsers(input);
            this.recipientsByRule.set(key, users);
            return users;
        });
    }

    public async resolveInboxRecipientUsers(input: {
        organizationId: string;
        ruleId: number;
        severity: string;
    }): Promise<string[]> {
        const users = await this.resolveRuleRecipientUsers(input);
        return filterUsersByNotificationPreference({
            organizationId: input.organizationId,
            userIds: users,
            channelType: 'in_app',
            severity: input.severity
        });
    }

    // Takes the rule's users, read before any transaction opens. That read is
    // cached and shares one in-flight promise; awaited inside a transaction it
    // holds a connection while the read waits for another, and a full pool of
    // such transactions waits on itself.
    public async resolveInboxRecipientUsersByMode(input: {
        organizationId: string;
        userIds: readonly string[];
        severity: string;
        txId?: number;
    }): Promise<ResolvedPreferenceUsers> {
        return resolveUsersByNotificationPreference({
            organizationId: input.organizationId,
            userIds: [...input.userIds],
            channelType: 'in_app',
            severity: input.severity,
            txId: input.txId
        });
    }

    public invalidateRuleRecipientUsers(input: {
        organizationId: string;
        ruleId: number;
    }): void {
        this.recipientsByRule.delete(cacheKey(input));
    }

    public invalidateOrganizationRecipientUsers(organizationId: string): void {
        for (const key of [...this.recipientsByRule.keys()]) {
            if (key.startsWith(`${organizationId}:`))
                this.recipientsByRule.delete(key);
        }
    }
}

function cacheKey(input: {organizationId: string; ruleId: number}): string {
    return `${input.organizationId}:${input.ruleId}`;
}

async function loadRuleRecipientUsers(input: {
    organizationId: string;
    ruleId: number;
}): Promise<string[]> {
    const result = await PostgresProvider.callMethod(
        'notifications.fn_alert_rule_recipient_users',
        {
            p_organization_id: input.organizationId,
            p_rule_id: input.ruleId
        }
    );
    const rows = (result?.rows ?? []) as Array<{user_id?: string}>;
    return rows.flatMap((row) => (row.user_id ? [row.user_id] : []));
}

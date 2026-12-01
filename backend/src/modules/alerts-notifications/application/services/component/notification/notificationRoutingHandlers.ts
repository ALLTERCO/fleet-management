// User notification preferences, on-call schedules, and routing policies.

import {Injectable} from '@nestjs/common';

import {withPostgresTransaction} from '../../../../../../platform/database/services/databasePostgresTxEntry.service';
import {requireOrganizationId} from '../../../../../../platform/rpc/scope';
import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../../platform/rpc/utils/validateOrThrow';
import {
    NOTIFICATION_ON_CALL_DELETE_PARAMS_SCHEMA,
    NOTIFICATION_ON_CALL_LIST_PARAMS_SCHEMA,
    NOTIFICATION_ON_CALL_RESOLVE_PARAMS_SCHEMA,
    NOTIFICATION_ON_CALL_SET_PARAMS_SCHEMA,
    NOTIFICATION_PREFERENCE_LIST_PARAMS_SCHEMA,
    NOTIFICATION_PREFERENCE_SET_PARAMS_SCHEMA,
    NOTIFICATION_ROUTING_DELETE_PARAMS_SCHEMA,
    NOTIFICATION_ROUTING_EVALUATE_PARAMS_SCHEMA,
    NOTIFICATION_ROUTING_LIST_PARAMS_SCHEMA,
    NOTIFICATION_ROUTING_SET_PARAMS_SCHEMA
} from '../../../../../../types/api/notification';
import {resolveOnCallSchedule} from '../../../utils/notification/OnCallScheduleResolver';
import {
    deleteOnCallSchedule,
    getOnCallSchedule,
    listOnCallSchedules,
    setOnCallSchedule
} from '../../notification/OnCallScheduleStore';
import {RoutingPolicyEvaluator} from '../../notification/RoutingPolicyEvaluator';
import {
    deleteRoutingPolicy,
    listRoutingPolicies,
    lockRoutingPolicyTree,
    type StoredRoutingPolicy,
    setRoutingPolicy
} from '../../notification/RoutingPolicyStore';
import {resolveRoutingResource} from '../../notification/routingResource';
import {
    listUserNotificationPreferences,
    setUserNotificationPreference
} from '../../notification/UserNotificationPreferences';
import {requireAuthenticatedUser} from './notificationHandlerContext';
import {
    assertContactPointsUsable,
    routingReach,
    routingSelectorsWithin
} from './routingPolicyScope';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {AccessibleReach} from '../../../../../../platform/rpc/reach';

function parseResolveTime(value: string | undefined): Date {
    if (!value) return new Date();
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
        throw RpcError.InvalidParams('Invalid on-call resolve time');
    }
    return new Date(parsed);
}

export async function listPreferences(params: unknown, sender: Caller) {
    const p = validateOrThrow<{organizationId?: string}>(
        params,
        NOTIFICATION_PREFERENCE_LIST_PARAMS_SCHEMA
    );
    const orgId = requireOrganizationId(sender, p);
    const userId = requireAuthenticatedUser(sender);

    return {
        items: await listUserNotificationPreferences({
            organizationId: orgId,
            userId
        })
    };
}

export async function setPreference(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        channelType: string;
        severityFilters: string[];
        quietHours: Record<string, unknown>;
        digestPreference: Record<string, unknown>;
        disabled: boolean;
    }>(params, NOTIFICATION_PREFERENCE_SET_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    const userId = requireAuthenticatedUser(sender);

    return setUserNotificationPreference({
        organizationId: orgId,
        userId,
        channelType: p.channelType,
        severityFilters: p.severityFilters,
        quietHours: p.quietHours,
        digestPreference: p.digestPreference,
        disabled: p.disabled
    });
}

export async function listOnCall(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        enabledOnly?: boolean;
    }>(params, NOTIFICATION_ON_CALL_LIST_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);

    return {
        items: await listOnCallSchedules({
            organizationId: orgId,
            enabledOnly: p.enabledOnly === true
        })
    };
}

export async function setOnCall(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        scheduleId?: number;
        name: string;
        timezone: string;
        rotationRules: unknown[];
        overrides: unknown[];
        target: Record<string, unknown>;
        enabled?: boolean;
    }>(params, NOTIFICATION_ON_CALL_SET_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);

    return setOnCallSchedule({
        organizationId: orgId,
        scheduleId: p.scheduleId,
        name: p.name,
        timezone: p.timezone,
        rotationRules: p.rotationRules,
        overrides: p.overrides,
        target: p.target,
        enabled: p.enabled !== false
    });
}

export async function deleteOnCall(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        scheduleId: number;
    }>(params, NOTIFICATION_ON_CALL_DELETE_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);

    return {
        deleted: await deleteOnCallSchedule({
            organizationId: orgId,
            scheduleId: p.scheduleId
        })
    };
}

export async function resolveOnCall(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        scheduleId: number;
        at?: string;
    }>(params, NOTIFICATION_ON_CALL_RESOLVE_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    const schedule = await getOnCallSchedule({
        organizationId: orgId,
        scheduleId: p.scheduleId
    });
    if (!schedule) {
        throw RpcError.Domain('ResourceNotFound', {
            message: `On-call schedule ${p.scheduleId} was not found`
        });
    }

    return resolveOnCallSchedule({
        schedule,
        at: parseResolveTime(p.at)
    });
}

export async function listRouting(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        enabledOnly?: boolean;
    }>(params, NOTIFICATION_ROUTING_LIST_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    const reach = await routingReach(sender, 'read');
    const policies = await listRoutingPolicies({
        organizationId: orgId,
        enabledOnly: p.enabledOnly === true
    });

    // A scoped reader sees the policies it could write, by the same selector rule.
    return {
        items: policies.filter((policy) =>
            routingSelectorsWithin(reach, [policy.resourceSelectors])
        )
    };
}

export async function setRouting(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        policyId?: number;
        parentPolicyId?: number | null;
        name: string;
        sortOrder?: number;
        labelMatchers: unknown[];
        severityMatchers: string[];
        resourceSelectors: unknown[];
        contactPoints: unknown[];
        groupingKeys: string[];
        muteWindows: unknown[];
        runtimeSilences: unknown[];
        inhibitionRules: unknown[];
        escalationStages: unknown[];
        enabled?: boolean;
    }>(params, NOTIFICATION_ROUTING_SET_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    const writer = {sender, reach: await routingReach(sender, 'update')};
    assertWithinRoutingReach(writer, [p.resourceSelectors]);
    await assertContactPointsUsable({
        sender,
        organizationId: orgId,
        policy: p
    });

    return withPostgresTransaction(async (txId) => {
        const tree =
            p.policyId === undefined
                ? []
                : await lockRoutingPolicyTree({
                      organizationId: orgId,
                      policyId: p.policyId,
                      txId
                  });
        const stored = tree.find((policy) => policy.id === p.policyId);
        if (p.policyId !== undefined && !stored) {
            throw RpcError.NotFound('routing_policy', p.policyId);
        }
        const parent = await lockParentPolicy({
            organizationId: orgId,
            parentPolicyId: p.parentPolicyId,
            tree,
            txId
        });
        assertWithinRoutingReach(writer, [
            ...(stored ? [stored.resourceSelectors] : []),
            ...(parent ? [parent.resourceSelectors] : [])
        ]);

        return setRoutingPolicy({
            organizationId: orgId,
            stored,
            policyId: p.policyId,
            parentPolicyId: p.parentPolicyId,
            name: p.name,
            sortOrder: p.sortOrder ?? 0,
            labelMatchers: p.labelMatchers,
            severityMatchers: p.severityMatchers,
            resourceSelectors: p.resourceSelectors,
            contactPoints: p.contactPoints,
            groupingKeys: p.groupingKeys,
            muteWindows: p.muteWindows,
            runtimeSilences: p.runtimeSilences,
            inhibitionRules: p.inhibitionRules,
            escalationStages: p.escalationStages,
            enabled: p.enabled !== false,
            txId
        });
    });
}

export async function deleteRouting(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        policyId: number;
    }>(params, NOTIFICATION_ROUTING_DELETE_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    const writer = {sender, reach: await routingReach(sender, 'delete')};

    return withPostgresTransaction(async (txId) => {
        // The delete cascades to every child, so each one is checked too.
        const tree = await lockRoutingPolicyTree({
            organizationId: orgId,
            policyId: p.policyId,
            txId
        });
        if (tree.length === 0) return {deleted: false};
        if (tree.some((policy) => policy.organizationId !== orgId)) {
            throw RpcError.PermissionDenied(sender.isAuthenticated());
        }
        assertWithinRoutingReach(
            writer,
            tree.map((policy) => policy.resourceSelectors)
        );
        return {
            deleted: await deleteRoutingPolicy({
                organizationId: orgId,
                policyId: p.policyId,
                txId
            })
        };
    });
}

interface RoutingWriter {
    sender: Caller;
    reach: AccessibleReach | null;
}

function assertWithinRoutingReach(
    writer: RoutingWriter,
    selectorSets: readonly (readonly unknown[])[]
): void {
    if (routingSelectorsWithin(writer.reach, selectorSets)) return;
    throw RpcError.PermissionDenied(writer.sender.isAuthenticated());
}

// A parent in another tenant is not found, and one under the policy is a loop.
async function lockParentPolicy(input: {
    organizationId: string;
    parentPolicyId: number | null | undefined;
    tree: readonly StoredRoutingPolicy[];
    txId: number;
}): Promise<StoredRoutingPolicy | undefined> {
    const {parentPolicyId} = input;
    if (parentPolicyId === null || parentPolicyId === undefined) {
        return undefined;
    }
    if (input.tree.some((policy) => policy.id === parentPolicyId)) {
        throw RpcError.InvalidParams(
            'parentPolicyId cannot be the policy or one of its children'
        );
    }
    const parentTree = await lockRoutingPolicyTree({
        organizationId: input.organizationId,
        policyId: parentPolicyId,
        txId: input.txId
    });
    const parent = parentTree.find((policy) => policy.id === parentPolicyId);
    if (!parent) throw RpcError.NotFound('routing_policy', parentPolicyId);
    return parent;
}

/** What NotificationRoutingHandlers offers its takers. */
export interface NotificationRoutingHandlersContract
    extends Pick<NotificationRoutingHandlers, 'evaluateRouting'> {}

/** Routing.Evaluate: which routing policies an alert with these facts matches. */
@Injectable()
export class NotificationRoutingHandlers
    implements NotificationRoutingHandlersContract
{
    constructor(private readonly routingPolicies: RoutingPolicyEvaluator) {}

    async evaluateRouting(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            organizationId?: string;
            severity: string;
            labels: Record<string, string>;
            resource?: {type: string; id: string};
        }>(params, NOTIFICATION_ROUTING_EVALUATE_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);
        // Place and group policies would show where a device sits; a device the
        // caller cannot read is answered like one that does not exist.
        if (
            p.resource?.type === 'device' &&
            !(await sender.canAccessDevice(p.resource.id))
        ) {
            throw RpcError.NotFound('device', p.resource.id);
        }
        const policies = await listRoutingPolicies({
            organizationId: orgId,
            enabledOnly: true
        });

        const resource = await resolveRoutingResource({
            organizationId: orgId,
            resource: p.resource,
            policies
        });

        return {
            matches: this.routingPolicies.evaluateRoutingPolicies({
                policies,
                severity: p.severity,
                labels: p.labels,
                resource
            })
        };
    }
}

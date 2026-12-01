import {Injectable} from '@nestjs/common';

import {Matchers, resourceSelectorsMatch} from './matchers';

import type {StoredRoutingPolicy} from './RoutingPolicyStore';

export interface RoutingEvaluationInput {
    policies: StoredRoutingPolicy[];
    severity: string;
    labels: Record<string, string>;
    resource?: {
        type: string;
        id: string;
    };
}

export interface RoutingEvaluationMatch {
    policyId: number;
    name: string;
    contactPoints: unknown[];
    groupingKeys: string[];
    muteWindows: unknown[];
    runtimeSilences: unknown[];
    inhibitionRules: unknown[];
    escalationStages: unknown[];
}

function orderedEnabledPolicies(
    policies: StoredRoutingPolicy[]
): StoredRoutingPolicy[] {
    return policies
        .filter((policy) => policy.enabled)
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

function severityMatches(matchers: string[], severity: string): boolean {
    return matchers.length === 0 || matchers.includes(severity);
}

function policyToMatch(policy: StoredRoutingPolicy): RoutingEvaluationMatch {
    return {
        policyId: policy.id,
        name: policy.name,
        contactPoints: policy.contactPoints,
        groupingKeys: policy.groupingKeys,
        muteWindows: policy.muteWindows,
        runtimeSilences: policy.runtimeSilences,
        inhibitionRules: policy.inhibitionRules,
        escalationStages: policy.escalationStages
    };
}

/** What RoutingPolicyEvaluator offers its takers. */
export interface RoutingPolicyEvaluatorContract
    extends Pick<RoutingPolicyEvaluator, 'evaluateRoutingPolicies'> {}

@Injectable()
export class RoutingPolicyEvaluator implements RoutingPolicyEvaluatorContract {
    constructor(private readonly matchers: Matchers) {}

    evaluateRoutingPolicies(
        input: RoutingEvaluationInput
    ): RoutingEvaluationMatch[] {
        return orderedEnabledPolicies(input.policies)
            .filter((policy) => this.policyMatches(policy, input))
            .map(policyToMatch);
    }

    private policyMatches(
        policy: StoredRoutingPolicy,
        input: RoutingEvaluationInput
    ): boolean {
        return (
            severityMatches(policy.severityMatchers, input.severity) &&
            this.matchers.labelMatchersMatch(
                policy.labelMatchers,
                input.labels
            ) &&
            resourceSelectorsMatch(policy.resourceSelectors, input.resource)
        );
    }
}

import {Injectable} from '@nestjs/common';

import type {OrganizationRuleEvaluationRequest} from '../../../../devices/public/types/devices.ruleEvaluation.types';

export type {OrganizationRuleEvaluationRequest} from '../../../../devices/public/types/devices.ruleEvaluation.types';

type OrganizationRuleEvaluator = (
    input: OrganizationRuleEvaluationRequest
) => void;

/** What the evaluation port offers its takers: register the one organization rule evaluator and schedule evaluations on it. */
export interface AlertEvaluationPortContract {
    registerOrganizationRuleEvaluator(
        evaluator: OrganizationRuleEvaluator
    ): void;
    scheduleOrganizationRuleEvaluation(
        input: OrganizationRuleEvaluationRequest
    ): void;
}

@Injectable()
export class AlertEvaluationPort implements AlertEvaluationPortContract {
    private organizationRuleEvaluator: OrganizationRuleEvaluator | null = null;

    public registerOrganizationRuleEvaluator(
        evaluator: OrganizationRuleEvaluator
    ): void {
        this.organizationRuleEvaluator = evaluator;
    }

    public scheduleOrganizationRuleEvaluation(
        input: OrganizationRuleEvaluationRequest
    ): void {
        this.organizationRuleEvaluator?.(input);
    }
}

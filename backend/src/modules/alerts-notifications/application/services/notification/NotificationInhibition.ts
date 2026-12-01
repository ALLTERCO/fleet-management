import {Injectable} from '@nestjs/common';

import {readObject, readStringArray} from '../../utils/notification/rowReaders';
import {Matchers} from './matchers';

import type {DeliveryPayload} from '../../types/delivery/types';

export interface InhibitionAlertFact {
    id: number;
    state: DeliveryPayload['state'];
    severity: string;
    labels: Record<string, string>;
}

export interface InhibitionDecision {
    inhibited: boolean;
    sourceAlertId?: number;
}

function severityAllowed(severity: string, raw: unknown): boolean {
    const allowed = readStringArray(raw);
    return allowed.length === 0 || allowed.includes(severity);
}

function readMatchers(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function readEqualLabels(rule: Record<string, unknown>): string[] {
    return readStringArray(rule.equalLabels ?? rule.equal);
}

function equalLabelsMatch(input: {
    labels: string[];
    source: Record<string, string>;
    target: Record<string, string>;
}): boolean {
    return input.labels.every(
        (label) => input.source[label] === input.target[label]
    );
}

/** What NotificationInhibition offers its takers. */
export interface NotificationInhibitionContract
    extends Pick<NotificationInhibition, 'evaluateInhibition'> {}

@Injectable()
export class NotificationInhibition implements NotificationInhibitionContract {
    constructor(private readonly matchers: Matchers) {}

    evaluateInhibition(input: {
        target: InhibitionAlertFact;
        sources: InhibitionAlertFact[];
        rules: unknown[];
    }): InhibitionDecision {
        if (input.target.state === 'resolved') return {inhibited: false};
        for (const rule of input.rules) {
            const decision = this.evaluateRule({rule, ...input});
            if (decision.inhibited) return decision;
        }
        return {inhibited: false};
    }

    private evaluateRule(input: {
        rule: unknown;
        target: InhibitionAlertFact;
        sources: InhibitionAlertFact[];
    }): InhibitionDecision {
        const rule = readObject(input.rule);
        if (!this.targetMatchesRule(input.target, rule))
            return {inhibited: false};
        const source = input.sources.find((candidate) =>
            this.sourceInhibitsTarget({
                source: candidate,
                target: input.target,
                rule
            })
        );
        return source
            ? {inhibited: true, sourceAlertId: source.id}
            : {inhibited: false};
    }

    private targetMatchesRule(
        target: InhibitionAlertFact,
        rule: Record<string, unknown>
    ): boolean {
        return (
            severityAllowed(target.severity, rule.targetSeverities) &&
            this.matchers.labelMatchersMatch(
                readMatchers(rule.targetMatchers),
                target.labels
            )
        );
    }

    private sourceInhibitsTarget(input: {
        source: InhibitionAlertFact;
        target: InhibitionAlertFact;
        rule: Record<string, unknown>;
    }): boolean {
        if (input.source.id === input.target.id) return false;
        if (!['active', 'acknowledged'].includes(input.source.state))
            return false;
        if (
            !severityAllowed(input.source.severity, input.rule.sourceSeverities)
        ) {
            return false;
        }
        if (
            !this.matchers.labelMatchersMatch(
                readMatchers(input.rule.sourceMatchers),
                input.source.labels
            )
        ) {
            return false;
        }
        return equalLabelsMatch({
            labels: readEqualLabels(input.rule),
            source: input.source.labels,
            target: input.target.labels
        });
    }
}

// Factory for binary sensor-alarm evaluators (flood, smoke, motion). They
// share one shape: scan every device signal, fire on the first that detects,
// auto-resolve when a signal reports clear. Each sensor supplies only its own
// detect/clear/text; the match + clear skeleton lives here once.

import {fingerprintV2} from '../../../utils/alert/fingerprint';
import {collectSignals, type Signal} from '../signals';

import type {AlertRuleKind} from '../../../../../../types/api/alert';
import type {
    ClearMatch,
    Evaluator,
    MatchResult
} from '../../../utils/alert/types';

export interface SensorAlarmSpec {
    kind: AlertRuleKind;
    // Channel id when the signal is alarming, else null.
    detect: (signal: Signal) => string | null;
    // True when the signal is explicitly clear (drives auto-resolve).
    isClear: (signal: Signal) => boolean;
    title: (signal: Signal) => string;
    message: (signal: Signal, channel: string) => string;
    // Omit to fall back to the rule's own severity.
    severity?: MatchResult['severity'];
}

export function makeSensorAlarmEvaluator(spec: SensorAlarmSpec): Evaluator {
    return {
        triggerKinds: ['device_status_changed'],
        clearKinds: ['device_status_changed'],

        match(event, rule): MatchResult | null {
            return this.matchAll?.(event, rule)[0] ?? null;
        },

        // One gateway can carry several sensors in alarm; each gets its own alert.
        matchAll(event, rule): MatchResult[] {
            if (rule.kind !== spec.kind) return [];
            if (event.kind !== 'device_status_changed') return [];
            if (!event.device) return [];
            const out: MatchResult[] = [];
            for (const signal of collectSignals(
                event.device,
                event.promotedAway
            )) {
                const channel = spec.detect(signal);
                if (!channel) continue;
                out.push({
                    fingerprintV2: fingerprintV2({
                        ruleId: rule.id,
                        subjectType: signal.subjectType,
                        subjectId: signal.subjectId
                    }),
                    title: spec.title(signal),
                    message: spec.message(signal, channel),
                    ...(spec.severity ? {severity: spec.severity} : {}),
                    subject: {type: signal.subjectType, id: signal.subjectId},
                    context: {shellyID: signal.gatewayShellyID, channel}
                });
            }
            return out;
        },

        // Resolve every cleared subject, not just the first.
        matchClearAll(event, rule): ClearMatch[] {
            if (rule.kind !== spec.kind) return [];
            if (event.kind !== 'device_status_changed') return [];
            if (!event.device) return [];
            const out: ClearMatch[] = [];
            for (const signal of collectSignals(
                event.device,
                event.promotedAway
            )) {
                if (!spec.isClear(signal)) continue;
                out.push({
                    fingerprintV2: fingerprintV2({
                        ruleId: rule.id,
                        subjectType: signal.subjectType,
                        subjectId: signal.subjectId
                    })
                });
            }
            return out;
        },

        matchClear(event, rule) {
            const [first] = this.matchClearAll?.(event, rule) ?? [];
            return first ?? null;
        }
    };
}

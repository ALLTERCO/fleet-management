import {promptIdentifier} from './ai/promptText';
import {RISKY_NODE_TYPES} from './aiAssistantAutomationWriteSummary.util';

export function riskWarning(types: readonly string[]): string[] {
    const byRisk = new Map<string, string[]>();
    for (const type of types) {
        if (!Object.hasOwn(RISKY_NODE_TYPES, type)) continue;
        const risk = RISKY_NODE_TYPES[type];
        byRisk.set(risk, [...(byRisk.get(risk) ?? []), type]);
    }
    if (byRisk.size === 0) return [];
    const parts = [...byRisk].map(
        ([risk, risky]) => `${risk} (${risky.map(promptIdentifier).join(', ')})`
    );
    return [`Warning: this flow ${parts.join(' and ')}.`];
}

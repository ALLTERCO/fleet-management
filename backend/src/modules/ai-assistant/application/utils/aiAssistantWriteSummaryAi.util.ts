import {promptIdentifier} from './ai/promptText';
import {
    IDENTIFIER_PARAM,
    MAX_PARAM_LINES,
    paramValue
} from './aiAssistantWriteSummary.util';

/** Writes that change what a customer pays; no estimate since projection is unreliable */
const BILLING_METHODS = new Set([
    'tariff.add',
    'tariff.assign',
    'tariff.update',
    'tariff.delete',
    'tariff.setdefault',
    'bill.set',
    'bill.delete'
]);

export function changesBilling(method: string): boolean {
    return BILLING_METHODS.has(method.trim().toLowerCase());
}

// Names that point a write at an address, a command or a switch, listed first.
const DANGEROUS_PARAMS = new Set([
    'url',
    'urls',
    'uri',
    'host',
    'hostname',
    'address',
    'ip',
    'server',
    'code',
    'cmd',
    'command',
    'script',
    'method',
    'enable',
    'enabled',
    'password',
    'secret',
    'token',
    'key'
]);

function paramRisk(key: string): number {
    if (DANGEROUS_PARAMS.has(key.toLowerCase())) return 0;
    return IDENTIFIER_PARAM.test(key) ? 1 : 2;
}

/** Every sent param as readable lines, riskiest first so the cap hides only harmless ones */
export function parameterLines(
    params: Record<string, unknown>,
    skip: ReadonlySet<string>
): {lines: string[]; incomplete: boolean} {
    const keys = Object.keys(params)
        .filter((key) => !skip.has(key) && params[key] !== undefined)
        .sort((a, b) => paramRisk(a) - paramRisk(b) || a.localeCompare(b));
    const lines: string[] = [];
    let incomplete = false;
    for (const key of keys.slice(0, MAX_PARAM_LINES)) {
        const {text, cut} = paramValue(params[key]);
        incomplete ||= cut;
        lines.push(`${promptIdentifier(key)}: ${text}`);
    }
    const hidden = keys.length - lines.length;
    if (hidden > 0) {
        incomplete = true;
        lines.push(`${hidden} more fields not shown.`);
    }
    return {lines, incomplete};
}

import type {AutomationSource} from '@modules/audit/public/types/audit.types';
import type {HeaderBag} from '../types/automationSourceContext.types';

const AUTOMATION_SOURCE_HEADERS = {
    flowId: 'x-fm-automation-flow-id',
    nodeId: 'x-fm-automation-node-id',
    flowName: 'x-fm-automation-flow-name'
} as const;

const ID_MAX = 64;

const NAME_MAX = 120;

function firstValue(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value;
}

function decoded(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

// Ids are Node-RED's own: letters, digits and a few separators.
function cleanId(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const value = decoded(raw)
        .replace(/[^A-Za-z0-9._:-]/g, '')
        .slice(0, ID_MAX);
    return value || undefined;
}

// U+0000-U+001F and U+007F each become a space.
function controlCharsToSpaces(text: string): string {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        out += code <= 0x1f || code === 0x7f ? ' ' : text[i];
    }
    return out;
}

// Names are free text; drop control characters so a log line stays one line.
function cleanName(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const value = controlCharsToSpaces(decoded(raw)).trim().slice(0, NAME_MAX);
    return value || undefined;
}

/** Reads the three headers; undefined when none carries a usable value. */
export function readAutomationSource(
    headers: HeaderBag
): AutomationSource | undefined {
    const source: AutomationSource = {
        flowId: cleanId(firstValue(headers[AUTOMATION_SOURCE_HEADERS.flowId])),
        nodeId: cleanId(firstValue(headers[AUTOMATION_SOURCE_HEADERS.nodeId])),
        flowName: cleanName(
            firstValue(headers[AUTOMATION_SOURCE_HEADERS.flowName])
        )
    };
    const present = Object.entries(source).filter(([, v]) => v !== undefined);
    return present.length > 0 ? Object.fromEntries(present) : undefined;
}

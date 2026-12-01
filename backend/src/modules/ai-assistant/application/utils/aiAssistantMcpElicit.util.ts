import type {RememberScope} from '../types/aiAssistantMcpElicit.types';
import type {ElicitationResult} from '../types/aiAssistantMcpSessions.types';

/** How long a "stop asking permanently" answer lasts. */
export const FOREVER_DAYS = 365;

// Show each choice's real length so 'a while' and 'permanently' hide nothing
export function lengthText(minutes: number): string {
    if (minutes < 120) return `${minutes} minutes`;
    if (minutes < 48 * 60) return `${Math.round(minutes / 60)} hours`;
    return `${Math.round(minutes / 1440)} days`;
}

// 2025-11-25 replaced the non-standard `enumNames` with a titled `oneOf`.
export const TITLED_ENUM_SINCE = '2025-11-25';

// Anything but an explicit accept-with-approve is a refusal; remember never survives it
export function readElicitationAnswer(result: ElicitationResult): {
    approved: boolean;
    remember: RememberScope;
} {
    if (result.action !== 'accept') return {approved: false, remember: 'none'};
    const approved = result.content?.approve === true;
    if (!approved) return {approved: false, remember: 'none'};
    return {approved: true, remember: rememberScope(result.content?.remember)};
}

function rememberScope(value: unknown): RememberScope {
    // true is the older boolean shape; honoured as the bounded choice, never permanent
    if (value === true || value === 'session') return 'ttl';
    if (value === 'never') return 'forever';
    return 'none';
}

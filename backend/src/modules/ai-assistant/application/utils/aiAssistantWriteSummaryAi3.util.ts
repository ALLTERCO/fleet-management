import {promptIdentifier, quoteForPrompt} from './ai/promptText';
import {deviceList} from './aiAssistantWriteSummary.util';

import type {WriteTarget} from '../types/aiAssistantWriteSummary.types';

/** What the write acts on in words, or null when params name nothing recognisable */
export function describeSubject(
    params: Record<string, unknown>,
    target?: WriteTarget
): string | null {
    if (target?.devices && target.devices.length > 0) {
        return deviceList(target);
    }
    if (Array.isArray(params.shellyIDs)) {
        return `${(params.shellyIDs as unknown[]).length} devices`;
    }
    const id = params.shellyID ?? params.deviceExternalId;
    if (id === undefined || id === null) return null;
    return device(params, target);
}

export function device(
    params: Record<string, unknown>,
    target?: WriteTarget
): string {
    const id = params.shellyID ?? params.deviceExternalId ?? params.id;
    const idText =
        id === undefined || id === null ? 'this device' : promptIdentifier(id);
    if (!target?.name) return idText;
    // Name, then where it is, then the id — an operator checks the first two and pastes the third.
    const where = target.location ? `, ${quoteForPrompt(target.location)}` : '';
    const state = target.online === false ? ', currently offline' : '';
    return `${quoteForPrompt(target.name)}${where} (${idText})${state}`;
}

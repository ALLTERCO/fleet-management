import {
    codePointCount,
    promptIdentifier,
    quoteAndMeasure,
    quoteForPrompt,
    showHiddenCharacters
} from './ai/promptText';

import type {WriteTarget} from '../types/aiAssistantWriteSummary.types';

// A name or other free text the caller chose: quoted, one line, escapes shown.
export function name(params: Record<string, unknown>, key: string): string {
    return quoteForPrompt(params[key]);
}

// An id: bare when plainly one, quoted when it is anything else.
export function str(params: Record<string, unknown>, key: string): string {
    return promptIdentifier(params[key]);
}

export const CODE_PREVIEW_POINTS = 200;

export const MAX_LISTED_DEVICES = 8;

export const MAX_PARAM_LINES = 8;

const MAX_PARAM_LINE_POINTS = 160;

export const IDENTIFIER_PARAM = /(?:^|_)ids?$|Ids?$/u;

// One value as a single line, cut at a fixed length. `cut` says text was lost.
export function paramValue(value: unknown): {text: string; cut: boolean} {
    if (typeof value === 'string') {
        const {quoted, cut} = quoteAndMeasure(value, MAX_PARAM_LINE_POINTS);
        return {text: quoted, cut};
    }
    const json = JSON.stringify(value) ?? String(value);
    const total = codePointCount(json);
    const cut = total > MAX_PARAM_LINE_POINTS;
    const shown = showHiddenCharacters(
        Array.from(json.slice(0, MAX_PARAM_LINE_POINTS * 2))
            .slice(0, MAX_PARAM_LINE_POINTS)
            .join('')
    );
    return {
        text: cut ? `${shown} (cut; ${total} characters in total)` : shown,
        cut
    };
}

/** The device list, named, with an honest tail when it is long. */
export function deviceList(target: WriteTarget): string {
    const devices = target.devices ?? [];
    const shown = devices
        .slice(0, MAX_LISTED_DEVICES)
        .map((d) =>
            d.name ? quoteForPrompt(d.name) : promptIdentifier(d.externalId)
        );
    const rest = devices.length - shown.length;
    const tail = rest > 0 ? ` and ${rest} more` : '';
    return `${devices.length} devices: ${shown.join(', ')}${tail}`;
}

/** For bulk calls shellyIDs is the device selector; skip the inner singular shellyID check */
export const DEVICE_SELECTOR_EQUIVALENTS: Readonly<Record<string, string>> = {
    shellyID: 'shellyIDs'
};

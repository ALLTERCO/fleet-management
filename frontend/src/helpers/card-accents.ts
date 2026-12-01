/**
 * Returns a data-type value suitable for the `.ec[data-type="..."]` CSS selector.
 * Normalizes aliases (e.g. 'roller' → 'cover', 'rgb' → 'rgbw').
 */
const TYPE_NORMALIZE: Record<string, string> = {
    light: 'dimmer',
    roller: 'cover',
    rgb: 'rgbw',
    cct: 'rgbw',
    rgbcct: 'bulb',
    em: 'energy',
    em1: 'energy',
    pm1: 'energy',
    temperature: 'temp',
    thermostat: 'trv',
    window: 'door',
    media: 'audio',
    input: 'inputbtn',
    voltmeter: 'voltage',
    cury: 'cury'
};

export function normalizeCardType(entityType: string): string {
    const lower = entityType.toLowerCase();
    return TYPE_NORMALIZE[lower] ?? lower;
}

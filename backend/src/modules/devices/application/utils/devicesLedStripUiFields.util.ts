import type {LedStripUiField} from '../../../../types/api/ledstrip';

// Runtime control surface — LedStrip.Set targets.
export const LEDSTRIP_UI_RUNTIME_FIELDS: LedStripUiField[] = [
    {key: 'on', kind: 'toggle'},
    {key: 'brightness', kind: 'slider', min: 0, max: 100, unit: '%'},
    {
        key: 'effect',
        kind: 'enum',
        catalogKey: 'effects',
        allowlistKey: 'effects'
    },
    {key: 'rgb', kind: 'color', requiresMod: 'rgb'},
    {
        key: 'palette',
        kind: 'enum',
        catalogKey: 'palettes',
        requiresMod: 'palette'
    },
    {
        key: 'intensity',
        kind: 'slider',
        min: 0,
        max: 100,
        unit: '%',
        requiresMod: 'intensity'
    },
    {key: 'speed', kind: 'slider', min: 0, max: 100, unit: '%'}
];

// Config surface (LedStrip.SetConfig targets).
export const LEDSTRIP_UI_CONFIG_FIELDS: LedStripUiField[] = [
    {key: 'name', kind: 'text'},
    {key: 'num_leds', kind: 'number', min: 1},
    {key: 'protocol', kind: 'enum', catalogKey: 'protocols'},
    {key: 'effects', kind: 'multiEnum', catalogKey: 'effects'},
    {key: 'initial_state', kind: 'number', min: 0, max: 2}
];

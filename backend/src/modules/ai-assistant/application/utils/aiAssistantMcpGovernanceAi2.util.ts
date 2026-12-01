import {
    automationApprovalBinding,
    BRIGHTNESS,
    bool,
    deviceControl,
    ID,
    idList,
    int,
    recordFits,
    rgb,
    text
} from './aiAssistantMcpGovernance.util';
import {
    isCredentialMethod,
    requiresHumanApproval
} from './aiAssistantMcpGovernanceAi.util';

import type {
    ApprovalCatalogFacts,
    RoutineRule
} from '../types/aiAssistantMcpGovernanceAi.types';

/** Routine-approvable writes: reversible, none touch access, credentials, code or firmware */
const ROUTINE_ACTIONS: Readonly<Record<string, RoutineRule>> = {
    // Device on/off/level/position
    'switch.set': deviceControl({on: bool}),
    'switch.toggle': deviceControl(),
    'light.set': deviceControl({on: bool, brightness: BRIGHTNESS}),
    'light.toggle': deviceControl(),
    'light.dimup': deviceControl({fade_rate: int(1, 5)}),
    'light.dimdown': deviceControl({fade_rate: int(1, 5)}),
    'light.dimstop': deviceControl(),
    'cover.open': deviceControl({duration: int(1, 3600)}),
    'cover.close': deviceControl({duration: int(1, 3600)}),
    'cover.stop': deviceControl(),
    'cover.gotoposition': deviceControl({
        pos: int(0, 100),
        slat_pos: int(0, 100)
    }),
    'cct.set': deviceControl({
        on: bool,
        brightness: BRIGHTNESS,
        ct: int(2700, 6500)
    }),
    'cct.toggle': deviceControl(),
    'rgb.set': deviceControl({on: bool, brightness: BRIGHTNESS, rgb}),
    'rgb.toggle': deviceControl(),
    'rgbw.set': deviceControl({
        on: bool,
        brightness: BRIGHTNESS,
        rgb,
        white: int(0, 255)
    }),
    'rgbw.toggle': deviceControl(),
    'rgbcct.set': deviceControl({
        on: bool,
        brightness: BRIGHTNESS,
        rgb,
        white: int(0, 255),
        ct: int(2700, 6500)
    }),
    'rgbcct.toggle': deviceControl(),
    // Names, labels and look
    'group.update': {
        values: {
            organizationId: text(120),
            id: int(0, 1_000_000),
            expectedRevision: int(0, 1_000_000_000)
        },
        patch: {
            name: text(),
            description: text(500),
            imageAssetId: text(120)
        }
    },
    'tag.update': {
        values: {organizationId: text(120), id: int(0, 1_000_000)},
        patch: {
            name: text(),
            description: text(500),
            color: text(40),
            icon: text(80),
            imageAssetId: text(120)
        }
    },
    'location.update': {
        values: {
            organizationId: text(120),
            id: int(0, 1_000_000),
            name: text(),
            sortOrder: int(-1_000_000, 1_000_000)
        }
    },
    'asset.setlabel': {
        values: {
            organizationId: text(120),
            id: text(120),
            label: text(200, true)
        }
    },
    // Dashboard layout
    'dashboard.update': {
        values: {id: int(0, 1_000_000), name: text()}
    },
    'dashboard.reorder': {values: {ids: idList}},
    'dashboard.reorderitems': {values: {dashboard: ID, itemIds: idList}},
    'dashboard.item.reorder': {values: {dashboardId: ID, itemIds: idList}},
    'dashboard.updateitemsize': {
        values: {dashboard: ID, itemId: ID, size: text(20)}
    },
    'dashboard.item.update': {
        values: {
            dashboardId: int(0, 1_000_000),
            itemId: int(0, 1_000_000),
            size: text(20),
            order: int(0, 1_000_000)
        }
    }
};

/** Each listed method with the params it may carry, for docs and tests. */
export function routineActionParams(): Record<string, string[]> {
    return Object.fromEntries(
        Object.entries(ROUTINE_ACTIONS).map(([method, rule]) => [
            method,
            [
                ...Object.keys(rule.values),
                ...Object.keys(rule.patch ?? {}).map((key) => `patch.${key}`)
            ]
        ])
    );
}

/** The writes routine mode may approve, for docs and tests. */
export function routineActionMethods(): string[] {
    return Object.keys(ROUTINE_ACTIONS).sort();
}

/** Is this exact call on the routine list, with only the params and values it allows? */
function routineActionAllowed(
    method: string,
    params: Record<string, unknown>
): boolean {
    const id = method.trim().toLowerCase();
    if (!Object.hasOwn(ROUTINE_ACTIONS, id)) return false;
    const rule = ROUTINE_ACTIONS[id];
    const {patch, ...rest} = params;
    if (!recordFits(rest, rule.values)) return false;
    if (rule.patch) return recordFits(patch, rule.patch);
    return patch === undefined;
}

/** Routine mode approves only ROUTINE_ACTIONS, never an automation or a credential */
export function allowsRoutineApproval(
    write: {method: string; params: Record<string, unknown>},
    facts: ApprovalCatalogFacts
): boolean {
    return (
        requiresHumanApproval(write, facts.safety) &&
        !isCredentialMethod(write.method) &&
        automationApprovalBinding(write.method) === undefined &&
        routineActionAllowed(write.method, write.params)
    );
}

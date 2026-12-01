// Human-readable summaries for prepared writes plus a param check against Describe

import {createHash} from 'node:crypto';

import {lineCount, quoteAndMeasure} from '../../utils/ai/promptText.js';
import {routineActionMethods} from '../../utils/aiAssistantMcpGovernanceAi2.util.js';
import {
    CODE_PREVIEW_POINTS,
    MAX_LISTED_DEVICES,
    name,
    str
} from '../../utils/aiAssistantWriteSummary.util';
import {
    changesBilling,
    parameterLines
} from '../../utils/aiAssistantWriteSummaryAi.util';
import {
    describeSubject,
    device
} from '../../utils/aiAssistantWriteSummaryAi3.util';
import {AUTOMATION_SUMMARY_BUILDERS} from './automationWriteSummary.js';

import type {WriteSummary} from '../../types/aiAssistantAutomationWriteSummary.types';
import type {WriteTarget} from '../../types/aiAssistantWriteSummary.types';

export type {WriteSummary};

// Per-method summary builders; methods without one fall back to a generic sentence
const BUILDERS: Record<
    string,
    (p: Record<string, unknown>, t?: WriteTarget) => WriteSummary
> = {
    'group.create': (p) => ({
        title: `Create group ${name(p, 'name')}.`,
        reversible: true
    }),
    'group.update': (p) => ({
        title: `Update group ${str(p, 'id')}.`,
        reversible: true,
        affected: `group ${str(p, 'id')}`
    }),
    'group.delete': (p) => ({
        title: `Delete group ${str(p, 'id')}. This removes the group.`,
        reversible: false,
        affected: `group ${str(p, 'id')}`
    }),
    'tag.create': (p) => ({
        title: `Create tag ${name(p, 'name')}.`,
        reversible: true
    }),
    'tag.delete': (p) => ({
        title: `Delete tag ${str(p, 'id')}.`,
        reversible: false,
        affected: `tag ${str(p, 'id')}`
    }),
    'location.create': (p) => ({
        title: `Create location ${name(p, 'name')}.`,
        reversible: true
    }),
    'dashboard.create': (p) => ({
        title: `Create dashboard ${name(p, 'name')}.`,
        reversible: true
    }),
    'alert.rule.create': () => ({
        title: 'Create an alert rule. It may trigger notifications.',
        reversible: true
    }),
    // Physical-effect families, where a generic sentence hides what is at stake
    'matter.factoryreset': (p, t) => ({
        title: `Factory reset ${device(p, t)}. It loses its configuration and pairing, and must be set up again on site.`,
        reversible: false,
        affected: device(p, t)
    }),
    'ota.update': (p, t) => ({
        title: `Install firmware on ${device(p, t)}. It reboots and is offline while it updates.`,
        reversible: false,
        affected: device(p, t)
    }),
    'shelly.update': (p, t) => ({
        title: `Install firmware on ${device(p, t)}. It reboots and is offline while it updates.`,
        reversible: false,
        affected: device(p, t)
    }),
    'device.replacehardware': (p, t) => ({
        title: `Move this device's identity and history onto replacement hardware ${device(p, t)}.`,
        reversible: false,
        affected: device(p, t)
    }),
    'em1.reverttofactorycalibration': (p, t) => ({
        title: `Revert ${device(p, t)} to factory calibration. Any calibration done on site is lost.`,
        reversible: false,
        affected: device(p, t)
    }),
    // The one write that is code: show size, how little is shown, and a fingerprint to compare
    'script.putcode': (p, t) => {
        const code = typeof p.code === 'string' ? p.code : '';
        const fingerprint = createHash('sha256')
            .update(code)
            .digest('hex')
            .slice(0, 16);
        const start = quoteAndMeasure(code, CODE_PREVIEW_POINTS);
        return {
            title: `Replace the code of script ${str(p, 'id')} on ${device(p, t)}. The code runs on the device.`,
            reversible: false,
            affected: device(p, t),
            details: [
                `Code: ${start.total} characters, ${lineCount(code)} lines, SHA-256 ${fingerprint}.`,
                `Only the start is shown; the rest runs too: ${start.quoted}`
            ],
            incomplete: start.cut
        };
    },
    ...AUTOMATION_SUMMARY_BUILDERS
};
// Named by the title or by the target lookup, so not repeated as parameters.
const SELECTOR_PARAMS = new Set(['shellyID', 'shellyIDs', 'deviceExternalId']);

// Destructive in the catalog but undone by the opposite call; warning on all warns on none
const REVERSIBLE_DESPITE_DESTRUCTIVE = new Set([
    // The same list routine mode approves: each is undone by the opposite call.
    ...routineActionMethods(),
    'boolean.set',
    'number.set',
    'text.set',
    'enum.set'
]);

/** safety comes from the catalog entry; without an entry assume it cannot be undone */
export function buildWriteSummary(
    method: string,
    params: Record<string, unknown>,
    safety?: {destructiveHint: boolean},
    target?: WriteTarget
): WriteSummary {
    const id = method.toLowerCase();
    const billing = changesBilling(id);
    const build = BUILDERS[id];
    // The generic sentence must still say what it acts on; Set on switch.Set told nothing
    const subject = describeSubject(params, target);
    const base = build
        ? build(params, target)
        : {
              title: `${method.split('.').pop() ?? method} on ${subject ?? method}.`,
              reversible:
                  REVERSIBLE_DESPITE_DESTRUCTIVE.has(id) ||
                  safety?.destructiveHint === false
          };
    const listed = withParameterLines(id, params, base);
    // A bulk list cut at eight names is something the person could not read.
    const withParams =
        (target?.devices?.length ?? 0) > MAX_LISTED_DEVICES
            ? {...listed, incomplete: true}
            : listed;
    if (!billing) return withParams;
    // Said in words, not a flag: a flag the operator never sees protects nobody
    return {
        ...withParams,
        billingImpact: true,
        title: `${withParams.title} This changes what customers are charged; check it against the contract before approving.`
    };
}

// Automation writes describe their settings; others also list sent params, none hidden
function withParameterLines(
    id: string,
    params: Record<string, unknown>,
    base: WriteSummary
): WriteSummary {
    if (id in AUTOMATION_SUMMARY_BUILDERS) return base;
    const skip = new Set(SELECTOR_PARAMS);
    if (id === 'script.putcode') {
        skip.add('code');
        skip.add('id');
    }
    const {lines, incomplete} = parameterLines(params, skip);
    if (lines.length === 0) return base;
    return {
        ...base,
        details: [...(base.details ?? []), ...lines],
        ...(incomplete || base.incomplete ? {incomplete: true} : {})
    };
}

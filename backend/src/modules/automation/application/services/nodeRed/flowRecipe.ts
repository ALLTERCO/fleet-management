// When/who/what is the shape of every shipped example; a hand-built flow may be any shape, so reading can fail.

import {Injectable} from '@nestjs/common';

import {isFlowTab} from '../../utils/automationFlowCatalog.util';
import {csv, readParams, splitCsv} from '../../utils/automationFlowRecipe.util';
import {FlowCatalog} from './flowCatalog';

import type {FlowObject} from '../../types/automationFlowClient.types';
import type {
    AutomationAction,
    AutomationRecipe,
    AutomationTarget,
    AutomationTrigger
} from '../../types/automationFlowRecipe.types';
import type {FlowRecord} from '../../types/automationNodeDefinitions.types';

const SERVER_NODE = 'fm-server';
const TARGET_NODE = 'fm-target';
const EVENT_NODE = 'fm-device-event';
const INJECT_NODE = 'inject';

/** Left to right, matching how the editor lays a flow out. */
const ROW_Y = 200;
const COLUMN_X = [180, 420, 660];

type IdFactory = (role: string) => string;

function triggerRecord(
    recipe: AutomationRecipe,
    ids: {flow: string; trigger: string; next: string; server: string}
): FlowRecord {
    const base = {
        id: ids.trigger,
        z: ids.flow,
        x: COLUMN_X[0],
        y: ROW_Y,
        wires: [[ids.next]]
    };
    if (recipe.when.kind === 'onEvents') {
        return {
            ...base,
            type: EVENT_NODE,
            name: `On ${recipe.when.events.join(', ')}`,
            server: ids.server,
            events: csv(recipe.when.events),
            filterJson: '{}'
        };
    }
    const cron = recipe.when.kind === 'cron' ? recipe.when.cron : '';
    const repeat =
        recipe.when.kind === 'everySeconds' ? String(recipe.when.seconds) : '';
    return {
        ...base,
        type: INJECT_NODE,
        name: cron ? `At ${cron}` : `Every ${repeat}s`,
        props: [],
        repeat,
        crontab: cron,
        once: false
    };
}

function targetRecord(
    recipe: AutomationRecipe,
    ids: {flow: string; target: string; next: string}
): FlowRecord {
    return {
        id: ids.target,
        type: TARGET_NODE,
        z: ids.flow,
        name: 'Target',
        deviceIds: csv(recipe.who.deviceIds),
        groupIds: csv(recipe.who.groupIds),
        locationIds: csv(recipe.who.locationIds),
        tagKeys: csv(recipe.who.tagKeys),
        fleet: recipe.who.fleet === true,
        x: COLUMN_X[1],
        y: ROW_Y,
        wires: [[ids.next]]
    };
}

function actionRecord(
    recipe: AutomationRecipe,
    nodeType: string,
    ids: {flow: string; action: string; server: string}
): FlowRecord {
    return {
        id: ids.action,
        type: nodeType,
        z: ids.flow,
        name: recipe.what.method,
        server: ids.server,
        operation: recipe.what.method,
        paramsSource: 'config',
        paramsJson: JSON.stringify(recipe.what.params ?? {}),
        x: COLUMN_X[2],
        y: ROW_Y,
        wires: [[]]
    };
}

/** The connection node, reused if the install already has one. */
function serverIdIn(records: readonly FlowRecord[]): string | null {
    const existing = records.find((record) => record.type === SERVER_NODE);
    return existing ? String(existing.id) : null;
}

/** Throws on input JSON Schema cannot catch: bare {kind:'cron'} would deploy an empty schedule that never fires. */
export function parseTrigger(
    value: Record<string, unknown>
): AutomationTrigger {
    const kind = String(value.kind ?? '');
    if (kind === 'cron') {
        const cron = String(value.cron ?? '').trim();
        if (!cron) {
            throw new InvalidAutomationRecipe(
                'when.kind is "cron" so when.cron is required'
            );
        }
        return {kind: 'cron', cron};
    }
    if (kind === 'everySeconds') {
        const seconds = Number(value.seconds);
        if (!Number.isFinite(seconds) || seconds < 1) {
            throw new InvalidAutomationRecipe(
                'when.kind is "everySeconds" so when.seconds must be 1 or more'
            );
        }
        return {kind: 'everySeconds', seconds: Math.floor(seconds)};
    }
    if (kind === 'onEvents') {
        const events = Array.isArray(value.events)
            ? value.events.map(String).filter(Boolean)
            : [];
        if (events.length === 0) {
            throw new InvalidAutomationRecipe(
                'when.kind is "onEvents" so when.events needs at least one event'
            );
        }
        return {kind: 'onEvents', events};
    }
    throw new InvalidAutomationRecipe(`unknown trigger kind "${kind}"`);
}

/** Throws when the target names nothing: an empty one only looks like it covers something. */
export function parseTarget(value: Record<string, unknown>): AutomationTarget {
    const strings = (key: string): string[] =>
        Array.isArray(value[key])
            ? (value[key] as unknown[]).map(String).filter(Boolean)
            : [];
    const numbers = (key: string): number[] =>
        Array.isArray(value[key])
            ? (value[key] as unknown[]).map(Number).filter(Number.isFinite)
            : [];
    const target: AutomationTarget = {
        deviceIds: strings('deviceIds'),
        groupIds: numbers('groupIds'),
        locationIds: numbers('locationIds'),
        tagKeys: strings('tagKeys'),
        fleet: value.fleet === true
    };
    const names =
        (target.deviceIds?.length ?? 0) +
        (target.groupIds?.length ?? 0) +
        (target.locationIds?.length ?? 0) +
        (target.tagKeys?.length ?? 0);
    if (names === 0 && !target.fleet) {
        throw new InvalidAutomationRecipe(
            'who names nothing; give devices, groups, locations or tags, or set fleet:true for every device'
        );
    }
    return target;
}

export function parseAction(value: Record<string, unknown>): AutomationAction {
    const method = String(value.method ?? '').trim();
    if (!method) throw new InvalidAutomationRecipe('what.method is required');
    const params = value.params;
    return {
        method,
        params:
            params && typeof params === 'object' && !Array.isArray(params)
                ? (params as Record<string, unknown>)
                : {}
    };
}

/** The node ids an existing automation already uses, so an edit keeps them. */
export function existingNodeIds(
    records: readonly FlowRecord[],
    flowId: string
): {trigger?: string; target?: string; action?: string} {
    const inside = records.filter((record) => record.z === flowId);
    const id = (record: FlowRecord | undefined) =>
        record ? String(record.id) : undefined;
    return {
        trigger: id(
            inside.find((r) => r.type === INJECT_NODE || r.type === EVENT_NODE)
        ),
        target: id(inside.find((r) => r.type === TARGET_NODE)),
        action: id(
            inside.find(
                (r) => r.operation !== undefined && r.type !== TARGET_NODE
            )
        )
    };
}

function readTrigger(record: FlowRecord | undefined): AutomationTrigger | null {
    if (!record) return null;
    if (record.type === EVENT_NODE) {
        return {kind: 'onEvents', events: splitCsv(record.events)};
    }
    if (record.type !== INJECT_NODE) return null;
    const cron = String(record.crontab ?? '');
    if (cron) return {kind: 'cron', cron};
    const seconds = Number(record.repeat);
    return Number.isFinite(seconds) && seconds > 0
        ? {kind: 'everySeconds', seconds}
        : null;
}

function readTarget(record: FlowRecord): AutomationTarget {
    return {
        deviceIds: splitCsv(record.deviceIds),
        groupIds: splitCsv(record.groupIds).map(Number).filter(Number.isFinite),
        locationIds: splitCsv(record.locationIds)
            .map(Number)
            .filter(Number.isFinite),
        tagKeys: splitCsv(record.tagKeys),
        fleet: record.fleet === true
    };
}

/** Null means built by hand: only the editor can change it; a guessed recipe written back would delete nodes. */
export function readRecipe(
    records: readonly FlowRecord[],
    flowId: string
): AutomationRecipe | null {
    const tab = records.find(
        (record) => isFlowTab(record) && record.id === flowId
    );
    if (!tab) return null;
    const inside = records.filter((record) => record.z === flowId);
    if (inside.length !== 3) return null;

    const target = inside.find((record) => record.type === TARGET_NODE);
    if (!target) return null;
    const trigger = readTrigger(
        inside.find(
            (record) =>
                record.type === INJECT_NODE || record.type === EVENT_NODE
        )
    );
    if (!trigger) return null;
    const action = inside.find(
        (record) => record.operation !== undefined && record !== target
    );
    if (!action) return null;

    return {
        name: String(tab.label ?? flowId),
        when: trigger,
        who: readTarget(target),
        what: {
            method: String(action.operation),
            params: readParams(action.paramsJson)
        }
    };
}

/** What FlowRecipe offers its takers. */
interface FlowRecipeContract extends Pick<FlowRecipe, 'buildRecipeFlow'> {}

@Injectable()
export class FlowRecipe implements FlowRecipeContract {
    public constructor(private readonly catalog: FlowCatalog) {}

    /** `keep` holds existing node ids so an update is an edit; no tab record, the tab is the envelope. */
    buildRecipeFlow(
        recipe: AutomationRecipe,
        context: {
            existing: readonly FlowRecord[];
            newId: IdFactory;
            flowId?: string;
            keep?: {trigger?: string; target?: string; action?: string};
        }
    ): FlowObject {
        const nodeType = this.catalog.nodeTypeForMethod(recipe.what.method);
        if (!nodeType) throw new UnknownAutomationMethod(recipe.what.method);

        const flow = context.flowId ?? context.newId('flow');
        const trigger = context.keep?.trigger ?? context.newId('trigger');
        const target = context.keep?.target ?? context.newId('target');
        const action = context.keep?.action ?? context.newId('action');
        const reusedServer = serverIdIn(context.existing);
        const server = reusedServer ?? context.newId('server');

        return {
            label: recipe.name,
            disabled: false,
            nodes: [
                triggerRecord(recipe, {flow, trigger, next: target, server}),
                targetRecord(recipe, {flow, target, next: action}),
                actionRecord(recipe, nodeType, {flow, action, server})
            ],
            // Only when there is nothing to reuse: a second connection node per automation is a mess to untangle.
            configs: reusedServer
                ? []
                : [
                      {
                          id: server,
                          type: SERVER_NODE,
                          name: 'Fleet Manager',
                          baseUrl: '',
                          wsUrl: ''
                      }
                  ]
        };
    }
}

export class UnknownAutomationMethod extends Error {
    constructor(method: string) {
        super(`no Fleet Manager method named ${method}`);
    }
}

export class InvalidAutomationRecipe extends Error {}

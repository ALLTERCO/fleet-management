import {createHash} from 'node:crypto';

import {
    codePointCount,
    promptIdentifier,
    quoteForPrompt
} from './ai/promptText';

import type {NodeRedTargetScope as NodeTargetScope} from '@modules/automation/public/types/automation.nodeRed.types';
import type {
    NodeRecord,
    Params
} from '../types/aiAssistantAutomationWriteSummaryAi.types';

// Node types that reach past the flow itself, and what that means in words.
export const RISKY_NODE_TYPES: Readonly<Record<string, string>> = {
    function: 'runs code',
    exec: 'runs code',
    'http request': 'reaches the network',
    'http in': 'reaches the network',
    'http response': 'reaches the network',
    'websocket in': 'reaches the network',
    'websocket out': 'reaches the network',
    'websocket-listener': 'reaches the network',
    'websocket-client': 'reaches the network',
    'tcp in': 'reaches the network',
    'tcp out': 'reaches the network',
    'tcp request': 'reaches the network',
    'udp in': 'reaches the network',
    'udp out': 'reaches the network',
    'mqtt in': 'reaches the network',
    'mqtt out': 'reaches the network',
    'mqtt-broker': 'reaches the network',
    'e-mail': 'reaches the network',
    file: 'reads or writes files',
    'file in': 'reads or writes files',
    watch: 'reads or writes files'
};

// Settings that hold a bare host rather than a URL.
const HOST_KEYS = ['host', 'server', 'broker', 'addr'] as const;

const URL_PATTERN = /\b(?:https?|wss?|mqtts?|tcp|udp):\/\/[^\s"'`<>)]+/gi;

export const MAX_LISTED = 8;

// Function and exec nodes whose code is shown, and how much of each.
const MAX_CODE_NODES = 3;

const CODE_PREVIEW_POINTS = 200;

const CODE_FIELDS: Readonly<Record<string, string>> = {
    function: 'func',
    exec: 'command'
};

// How deep a node's settings are searched for addresses.
const MAX_SCAN_DEPTH = 6;

// Shows function/exec node code, since it runs; the start gets a count and fingerprint
export function codeLines(nodes: readonly NodeRecord[]): {
    lines: string[];
    cut: boolean;
} {
    const withCode = nodes.filter((node) =>
        Object.hasOwn(CODE_FIELDS, str(node.type))
    );
    const lines = withCode.slice(0, MAX_CODE_NODES).map((node) => {
        const source = String(node[CODE_FIELDS[str(node.type)]] ?? '');
        const points = codePointCount(source);
        const fingerprint = createHash('sha256')
            .update(source)
            .digest('hex')
            .slice(0, 16);
        return `Code of ${str(node.type)} ${quoteForPrompt(node.name ?? node.id)}: ${points} characters, SHA-256 ${fingerprint}. Only the start is shown; the rest runs too: ${quoteForPrompt(source, CODE_PREVIEW_POINTS)}`;
    });
    const hidden = withCode.length - lines.length;
    const clipped = withCode
        .slice(0, MAX_CODE_NODES)
        .some(
            (node) =>
                codePointCount(
                    String(node[CODE_FIELDS[str(node.type)]] ?? '')
                ) > CODE_PREVIEW_POINTS
        );
    if (hidden > 0) lines.push(`${hidden} more code nodes not shown.`);
    return {lines, cut: hidden > 0 || clipped};
}

// Nodes and config nodes of the tab and of every subflow it brings along.
export function graphNodes(graph: Params): NodeRecord[] {
    const subflows = array(graph.subflows).map(record);
    return [
        ...array(graph.nodes),
        ...array(graph.configs),
        ...subflows.flatMap((sub) => [
            ...array(sub.nodes),
            ...array(sub.configs)
        ])
    ].map(record);
}

export function addressLine(nodes: readonly NodeRecord[]): {
    lines: string[];
    cut: boolean;
} {
    const found = new Set<string>();
    for (const node of nodes) collectAddresses(node, found, 0);
    if (found.size === 0) return {lines: [], cut: false};
    return {
        lines: [`Addresses it contacts: ${listed([...found].sort())}.`],
        cut: found.size > MAX_LISTED
    };
}

function collectAddresses(value: unknown, found: Set<string>, depth: number) {
    if (depth > MAX_SCAN_DEPTH) return;
    if (typeof value === 'string') {
        for (const match of value.match(URL_PATTERN) ?? []) found.add(match);
        return;
    }
    if (Array.isArray(value)) {
        for (const item of value) collectAddresses(item, found, depth + 1);
        return;
    }
    if (!value || typeof value !== 'object') return;
    const node = value as NodeRecord;
    for (const key of HOST_KEYS) {
        const host = node[key];
        if (typeof host === 'string' && host.trim() && !host.includes('://')) {
            found.add(host.trim());
        }
    }
    for (const item of Object.values(node)) {
        collectAddresses(item, found, depth + 1);
    }
}

export function startLine(properties: Params): string {
    return properties.disabled === true
        ? 'It is saved switched off.'
        : 'It starts running as soon as it is saved.';
}

export function targetLine(scope: NodeTargetScope): string {
    const parts = [
        ...(scope.fleet ? ['the whole fleet'] : []),
        ...(scope.deviceIds.length
            ? [`devices ${listed(scope.deviceIds)}`]
            : []),
        ...(scope.groupIds.length ? [`groups ${listed(scope.groupIds)}`] : []),
        ...(scope.locationIds.length
            ? [`places ${listed(scope.locationIds)}`]
            : []),
        ...(scope.tagKeys.length ? [`tags ${listed(scope.tagKeys)}`] : [])
    ];
    return parts.length
        ? `Targets: ${parts.join('; ')}.`
        : 'Targets: no devices named.';
}

export function recipeDetails(p: Params): string[] {
    const when = record(p.when);
    const who = record(p.who);
    const what = record(p.what);
    const scope: NodeTargetScope = {
        deviceIds: array(who.deviceIds).map(String),
        groupIds: array(who.groupIds).map(Number),
        locationIds: array(who.locationIds).map(Number),
        tagKeys: array(who.tagKeys).map(String),
        fleet: who.fleet === true
    };
    return [
        ...(p.when ? [`Runs: ${recipeSchedule(when)}.`] : []),
        ...(p.who ? [targetLine(scope)] : []),
        ...(p.what ? [`Action: ${shown(what.method)}.`] : [])
    ];
}

function recipeSchedule(when: Params): string {
    if (when.kind === 'cron') return `cron ${quoteForPrompt(when.cron)}`;
    if (when.kind === 'everySeconds') return `every ${shown(when.seconds)} s`;
    return `on events ${listed(array(when.events).map(String))}`;
}

export function scopedDetails(p: Params): string[] {
    const schedule = record(p.schedule);
    const runs =
        schedule.kind === 'timer'
            ? `every ${shown(schedule.seconds)} s`
            : `cron ${quoteForPrompt(schedule.expression)}`;
    return [
        `Runs: ${runs}.`,
        `Targets: devices ${listed(array(p.deviceIds).map(String))}.`,
        `Action: ${shown(p.method)}.`
    ];
}

export function graphLabel(p: Params): string {
    const label = record(record(p.graph).properties).label;
    return quoteForPrompt(
        typeof label === 'string' && label ? label : 'unnamed'
    );
}

// A list, named, with an honest tail when it is long.
export function listed(values: readonly (string | number)[]): string {
    const shown = values.slice(0, MAX_LISTED).map(promptIdentifier);
    const rest = values.length - shown.length;
    return `${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}

// Plain text for lookups (node types, keys); never shown as is.
export function str(value: unknown): string {
    return typeof value === 'string' ? value : String(value ?? '?');
}

// Shown to the person: an id bare when plainly one, anything else quoted.
export function shown(value: unknown): string {
    return promptIdentifier(value);
}

export function record(value: unknown): Params {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Params)
        : {};
}

function array(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

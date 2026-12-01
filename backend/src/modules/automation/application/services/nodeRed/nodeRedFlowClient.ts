// Graph writes use Node-RED revision checks to reject concurrent editor changes; recipes keep the single-flow API.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {NODE_RED_SERVER_IDENTITY} from '../../utils/automationEditorUserToken.util';
import {isRecord, jsonBody} from '../../utils/automationNodeRedFlowClient.util';
import {parseNodeRedNodeDefinitions} from '../../utils/nodeRed/nodeDefinitions.utils';
import {nodeRedUserHeader} from './editorUserToken';
import {nodeRedLockedOrg} from './orgLock';

import type {
    FlowObject,
    FlowsPayload,
    InstalledNodeRed
} from '../../types/automationFlowClient.types';
import type {
    FlowRecord,
    NodeRedNodeDefinitions
} from '../../types/automationNodeDefinitions.types';

export type {FlowRecord};

const FLOWS_PATH = '/flows';
const FLOW_PATH = '/flow';
const NODES_PATH = '/nodes';
const NODE_DEFINITIONS_PATH = '/fleet-manager-node-red/node-definitions';

/** Headers on every server-side Node-RED call: the proxy secret and, when locked, the organization. */
export function nodeRedServerHeaders(): Record<string, string> {
    const org = nodeRedLockedOrg();
    return {
        'x-fm-node-red-proxy-secret': tuning.nodeRed.proxySecret,
        ...(org ? {'x-fm-organization-id': org} : {})
    };
}

/** Admin API headers: the server headers plus Fleet Manager's own user. */
export function nodeRedAdminHeaders(): Record<string, string> {
    return {
        ...nodeRedServerHeaders(),
        ...nodeRedUserHeader(NODE_RED_SERVER_IDENTITY)
    };
}

/** Path Node-RED serves its editor and admin API under. */
export function nodeRedAdminRoot(): string {
    const {pathname} = new URL(tuning.nodeRed.proxyTarget);
    const adminRoot = pathname === '/' ? '/node-red/red' : pathname;
    return adminRoot.replace(/\/+$/, '');
}

/** True for the editor and admin API, false for flow HTTP endpoints. */
export function isNodeRedAdminPath(pathname: string): boolean {
    const adminRoot = nodeRedAdminRoot();
    return pathname === adminRoot || pathname.startsWith(`${adminRoot}/`);
}

/** Full URL of a Node-RED admin API path, e.g. `/flows`. */
export function nodeRedAdminUrl(path: string): string {
    const target = new URL(tuning.nodeRed.proxyTarget);
    target.pathname = `${nodeRedAdminRoot()}${path}`;
    return target.toString();
}

async function callNodeRed(
    path: string,
    init: {method: string; body?: string; headers?: Record<string, string>}
): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(
        () => controller.abort(),
        tuning.nodeRed.proxyTimeoutMs
    );
    try {
        const res = await fetch(nodeRedAdminUrl(path), {
            method: init.method,
            headers: {
                ...nodeRedAdminHeaders(),
                accept: 'application/json',
                ...(init.headers ?? {})
            },
            ...(init.body === undefined ? {} : {body: init.body}),
            signal: controller.signal
        });
        if (!res.ok) {
            throw new NodeRedRequestError(res.status);
        }
        return res;
    } finally {
        clearTimeout(timer);
    }
}

/** Read the revision and full flow set for an atomic graph mutation. */
export async function fetchNodeRedFlows(): Promise<FlowsPayload> {
    const res = await callNodeRed(FLOWS_PATH, {
        method: 'GET',
        headers: {'Node-RED-API-Version': 'v2'}
    });
    const payload: unknown = await res.json();
    if (
        !isRecord(payload) ||
        typeof payload.rev !== 'string' ||
        !Array.isArray(payload.flows) ||
        !payload.flows.every(isRecord)
    ) {
        throw new TypeError('Node-RED returned an invalid v2 flow response');
    }
    return {rev: payload.rev, flows: payload.flows};
}

/** Read the enabled node types from Node-RED's installed-node registry. */
export async function fetchNodeRedNodeTypes(): Promise<Set<string>> {
    const res = await callNodeRed(NODES_PATH, {method: 'GET'});
    const payload: unknown = await res.json();
    if (
        !Array.isArray(payload) ||
        !payload.every(
            (nodeSet) =>
                isRecord(nodeSet) &&
                typeof nodeSet.enabled === 'boolean' &&
                Array.isArray(nodeSet.types) &&
                nodeSet.types.every((type) => typeof type === 'string')
        )
    ) {
        throw new TypeError(
            'Node-RED returned an invalid installed-node response'
        );
    }
    return new Set(
        payload
            .filter((nodeSet) => nodeSet.enabled)
            .flatMap((nodeSet) => nodeSet.types as string[])
    );
}

/** Read the installed editor definitions described by the Fleet package. */
async function fetchNodeRedNodeDefinitions(): Promise<NodeRedNodeDefinitions> {
    const res = await callNodeRed(NODE_DEFINITIONS_PATH, {method: 'GET'});
    return parseNodeRedNodeDefinitions(await res.json());
}

/** What graph validation needs from Node-RED: what is installed there. */
interface InstalledNodeRedReader {
    fetchInstalledNodeRed(): Promise<InstalledNodeRed>;
}

@Injectable()
export class NodeRedFlowClient implements InstalledNodeRedReader {
    private readonly logger = getLogger('node-red-flows');

    /** Read enabled node types and their installed editor definitions. */
    public async fetchInstalledNodeRed(): Promise<InstalledNodeRed> {
        const [types, definitions] = await Promise.all([
            fetchNodeRedNodeTypes(),
            this.definitionsOrNull()
        ]);
        return {types, definitions};
    }

    // Graph checks still run without definitions; coverage then says so.
    private async definitionsOrNull(): Promise<NodeRedNodeDefinitions | null> {
        try {
            return await fetchNodeRedNodeDefinitions();
        } catch (error) {
            this.logger.warn('Node-RED node definitions are unavailable', {
                err: error
            });
            return null;
        }
    }
}

/** Atomic; callers must not retry a 409 with a newer revision, that would hide a concurrent edit. */
export async function deployNodeRedFlows(
    revision: string,
    flows: readonly FlowRecord[]
): Promise<string> {
    const body = jsonBody({rev: revision, flows});
    const res = await callNodeRed(FLOWS_PATH, {
        method: 'POST',
        body: body.body,
        headers: {
            ...body.headers,
            'Node-RED-API-Version': 'v2',
            'Node-RED-Deployment-Type': 'flows'
        }
    });
    const payload: unknown = await res.json();
    if (!isRecord(payload) || typeof payload.rev !== 'string') {
        throw new TypeError('Node-RED returned an invalid v2 deploy response');
    }
    return payload.rev;
}

/** Node-RED assigns the id and rewrites every node's `z`: ids we send are suggestions, the returned id is truth. */
export async function createNodeRedFlow(flow: FlowObject): Promise<string> {
    const res = await callNodeRed(FLOW_PATH, {
        method: 'POST',
        ...jsonBody(flow)
    });
    const created = (await res.json()) as {id?: string};
    if (!created?.id) {
        throw new Error('Node-RED accepted the automation but returned no id');
    }
    return created.id;
}

/** Replaces one automation. Node-RED stops its nodes, then starts the new set. */
export async function updateNodeRedFlow(
    flowId: string,
    flow: FlowObject
): Promise<void> {
    await callNodeRed(`${FLOW_PATH}/${encodeURIComponent(flowId)}`, {
        method: 'PUT',
        ...jsonBody({...flow, id: flowId})
    });
}

export async function deleteNodeRedFlow(flowId: string): Promise<void> {
    await callNodeRed(`${FLOW_PATH}/${encodeURIComponent(flowId)}`, {
        method: 'DELETE'
    });
}

export class NodeRedRequestError extends Error {
    constructor(readonly status: number) {
        super(`Node-RED returned ${status}`);
        this.name = 'NodeRedRequestError';
    }
}

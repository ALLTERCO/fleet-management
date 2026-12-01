// Editor deploys are audited from the request body (ids and hashes only), because the editor acts as one shared service user.

import {logRpc} from '@modules/audit/public/audit.bridge';

import {
    flowHashes,
    MAX_CAPTURE_BYTES,
    nodesAndRev,
    sha256
} from '../../utils/automationEditorDeployAudit.util';
import {nodeRedAdminRoot} from './nodeRedFlowClient';

import type {user_t} from '@platform/rpc/types';
import type express from 'express';
import type {EditorDeployFlow} from '../../types/automationEditorDeployAudit.types';

const EDITOR_DEPLOY_AUDIT_METHOD = 'NodeRed.EditorDeploy';
const DEPLOYMENT_TYPES = new Set(['full', 'nodes', 'flows', 'reload']);

interface EditorDeployDetails {
    deploymentType: string;
    rev?: string;
    bodySha256?: string;
    flows?: EditorDeployFlow[];
    flowsUnknown?: boolean;
}

export function isEditorDeployRequest(
    method: string,
    pathname: string
): boolean {
    return method === 'POST' && pathname === `${nodeRedAdminRoot()}/flows`;
}

export class DeployBodyCapture {
    #chunks: Buffer[] = [];
    #size = 0;
    #overflow = false;

    add(chunk: Buffer | string): void {
        if (this.#overflow) return;
        const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        this.#size += buffer.length;
        if (this.#size > MAX_CAPTURE_BYTES) {
            this.#overflow = true;
            this.#chunks = [];
            return;
        }
        this.#chunks.push(buffer);
    }

    get overflow(): boolean {
        return this.#overflow;
    }

    body(): Buffer {
        return Buffer.concat(this.#chunks);
    }
}

export function summarizeEditorDeploy(
    capture: DeployBodyCapture,
    deploymentType: string | undefined
): EditorDeployDetails {
    const type = deploymentType?.toLowerCase() ?? '';
    const details: EditorDeployDetails = {
        deploymentType: DEPLOYMENT_TYPES.has(type) ? type : 'unknown'
    };
    if (capture.overflow) return {...details, flowsUnknown: true};
    const body = capture.body();
    try {
        const {nodes, rev} = nodesAndRev(JSON.parse(body.toString('utf8')));
        return {
            ...details,
            rev,
            bodySha256: sha256(body),
            flows: flowHashes(nodes)
        };
    } catch {
        return {...details, bodySha256: sha256(body), flowsUnknown: true};
    }
}

/** Writes one audit row for a deploy Node-RED accepted. */
export function auditEditorDeploy(
    user: user_t,
    statusCode: number,
    capture: DeployBodyCapture,
    deploymentType: string | undefined
): void {
    if (statusCode < 200 || statusCode >= 300) return;
    logRpc({
        username: user.username,
        actorUserId: user.userId,
        method: EDITOR_DEPLOY_AUDIT_METHOD,
        params: {
            ...summarizeEditorDeploy(capture, deploymentType),
            status: statusCode
        },
        organizationId: user.organizationId
    });
}

/** Tees the request body into a capture without touching the forwarded stream. */
export function captureRequestBody(
    req: express.Request,
    rawBody: Buffer | undefined
): DeployBodyCapture {
    const capture = new DeployBodyCapture();
    if (Buffer.isBuffer(rawBody)) capture.add(rawBody);
    else req.on('data', (chunk: Buffer | string) => capture.add(chunk));
    return capture;
}

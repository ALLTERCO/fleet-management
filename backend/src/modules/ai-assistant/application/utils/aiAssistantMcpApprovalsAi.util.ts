import {createHash} from 'node:crypto';

import {boundGraphParams} from './aiAssistantAutomationProfileAi.util';
import {paramDigest, subjectOf} from './aiAssistantMcpApprovals.util';
import {FOREVER_DAYS} from './aiAssistantMcpElicit.util';
import {automationApprovalBinding} from './aiAssistantMcpGovernance.util';

import type {OperateCaller} from '../types/ai/types';
import type {StandingApprovalTarget} from '../types/aiAssistantMcpApprovals.types';

// A 'forever' grant is long, not eternal: the store expires it so it never pins a slot
export const FOREVER_MS = FOREVER_DAYS * 24 * 60 * 60 * 1000;

// Graph writes pin the whole graph; other rememberable writes name the one automation
function boundParams(
    method: string,
    params: Record<string, unknown>
): Record<string, unknown> {
    const binding = automationApprovalBinding(method);
    if (!binding || binding === 'none') return params;
    if (binding === 'graph') return boundGraphParams(params);
    const bound: Record<string, unknown> = {};
    for (const key of binding) {
        if (params[key] !== undefined) bound[key] = params[key];
    }
    return bound;
}

/** Binding of a remembered yes; undefined without user id, org and key id (names recur) */
export function standingApprovalTarget(
    caller: OperateCaller,
    method: string,
    params: Record<string, unknown>
): StandingApprovalTarget | undefined {
    if (!caller.userId || !caller.organizationId || !caller.credentialId) {
        return undefined;
    }
    const bound = boundParams(method, params);
    const subject = subjectOf(bound);
    const normalizedMethod = method.trim().toLowerCase();
    const key = [
        caller.userId,
        caller.organizationId,
        caller.credentialId,
        normalizedMethod,
        subject ? `${subject}&` : '',
        `params=${paramDigest(method, bound)}`
    ].join('|');
    return {
        id: createHash('sha256').update(key).digest('hex'),
        key,
        organizationId: caller.organizationId,
        userId: caller.userId,
        username: caller.username,
        method: normalizedMethod,
        subject
    };
}

import {createHash, timingSafeEqual} from 'node:crypto';

import {stableJson} from '@platform/shared/utils/stableJson.js';

import type {OperateElicit} from '../types/aiAssistantAgentOperate.types';
import type {ApprovalCall} from '../types/aiAssistantMcpInputRequests.types';

// The one question Fleet asks; its key in inputRequests and inputResponses.
export const APPROVAL_INPUT_KEY = 'fleet_approval';

export function digest(value: unknown): string {
    return createHash('sha256').update(stableJson(value)).digest('hex');
}

export function sameText(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
}

export function callDigest(call: ApprovalCall): string {
    return digest([call.tool, call.args]);
}

export function promptDigest(prompt: Parameters<OperateElicit>[0]): string {
    return digest([
        prompt.message,
        prompt.method,
        prompt.allowRemember,
        prompt.longestRemember
    ]);
}

// Stateless clients get input_required; echoed state is signed, call-bound, single-use

import {createHmac, randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {getJwtToken} from '@platform/config/jwtSecret';
import {tuning} from '@platform/config/tuning';

import {McpError} from '../../types/aiAssistantMcp.error.js';
import {readElicitationAnswer} from '../../utils/aiAssistantMcpElicit.util.js';
import {
    APPROVAL_INPUT_KEY,
    callDigest,
    promptDigest,
    sameText
} from '../../utils/aiAssistantMcpInputRequests.util';
import {invalidState} from '../../utils/aiAssistantMcpInputRequestsAi.util';
import {
    asElicitationResult,
    bindingOf
} from '../../utils/aiAssistantMcpSessions.util.js';
import {buildElicitationParams} from './mcpElicit.js';
import {McpGovernance} from './mcpGovernance.js';
import {InputRequiredSignal} from './mcpProtocolEra.js';

import type {OperateElicit} from '../../types/aiAssistantAgentOperate.types';
import type {ApprovalCall} from '../../types/aiAssistantMcpInputRequests.types';
import type {RequestStatePayload} from '../../types/aiAssistantMcpInputRequestsAi.types';

// Domain separation from every other HMAC over the same secret.
const PURPOSE = 'mcp-input-required-v1:';

/** What a retry brought back, exactly as the client sent it. */
interface ApprovalRetry {
    inputResponses?: unknown;
    requestState?: unknown;
}

function mac(encoded: string): string {
    return createHmac('sha256', getJwtToken())
        .update(PURPOSE + encoded)
        .digest('base64url');
}

function signState(call: ApprovalCall, prompt: string): string {
    const issuedAt = Date.now();
    const payload: RequestStatePayload = {
        v: 1,
        b: bindingOf(call.owner),
        c: callDigest(call),
        p: prompt,
        n: randomUUID(),
        iat: issuedAt,
        exp: issuedAt + tuning.mcp.elicitTimeoutSec * 1000
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${mac(encoded)}`;
}

function decodeState(state: unknown): RequestStatePayload {
    if (typeof state !== 'string') {
        throw invalidState('requestState must be the string this server sent');
    }
    const [encoded, signature, extra] = state.split('.');
    if (!encoded || !signature || extra !== undefined) {
        throw invalidState('requestState is malformed');
    }
    if (!sameText(signature, mac(encoded))) {
        throw invalidState('requestState was not issued by this server');
    }
    try {
        return JSON.parse(
            Buffer.from(encoded, 'base64url').toString('utf8')
        ) as RequestStatePayload;
    } catch {
        throw invalidState('requestState is malformed');
    }
}

/** State from another principal, another call, or past expiry is never accepted */
function verifyState(state: unknown, call: ApprovalCall): RequestStatePayload {
    const payload = decodeState(state);
    if (
        payload.v !== 1 ||
        typeof payload.p !== 'string' ||
        typeof payload.iat !== 'number' ||
        typeof payload.exp !== 'number'
    ) {
        throw invalidState('requestState is malformed');
    }
    if (payload.b !== bindingOf(call.owner)) {
        throw invalidState('requestState belongs to another principal');
    }
    if (payload.c !== callDigest(call)) {
        throw invalidState('requestState belongs to another call');
    }
    if (payload.exp <= Date.now()) {
        throw invalidState('requestState has expired; call again without it');
    }
    return payload;
}

/** Checks state is for this principal and call and unexpired; does not claim it */
export function retryCarriesIssuedState(
    call: ApprovalCall,
    requestState: unknown
): boolean {
    if (requestState === undefined) return false;
    try {
        verifyState(requestState, call);
        return true;
    } catch (error) {
        if (
            error instanceof McpError &&
            error.reason === 'invalid_request_state'
        )
            return false;
        throw error;
    }
}

/** Reads the human's answer a stateless retry brought back, once. */
interface ApprovalRetryReader {
    readApprovalRetry(
        call: ApprovalCall,
        retry: ApprovalRetry
    ): Promise<{prompt: string; response: unknown} | undefined>;
}

@Injectable()
export class McpInputRequests implements ApprovalRetryReader {
    public constructor(private readonly governance: McpGovernance) {}

    /** No state means no answer (unsigned is never consent); bad or used state throws */
    public async readApprovalRetry(
        call: ApprovalCall,
        retry: ApprovalRetry
    ): Promise<{prompt: string; response: unknown} | undefined> {
        const responses = McpInputRequests.readResponses(retry.inputResponses);
        if (retry.requestState === undefined) return undefined;
        const payload = verifyState(retry.requestState, call);
        await this.claimState(String(retry.requestState), payload);
        return {prompt: payload.p, response: responses[APPROVAL_INPUT_KEY]};
    }

    // One use per state in the shared store; an unreachable store refuses it (fails closed)
    private async claimState(
        state: string,
        payload: RequestStatePayload
    ): Promise<void> {
        try {
            await this.governance.claimToken(state, {
                issuedAtMs: payload.iat,
                expiresAtMs: payload.exp
            });
        } catch (error) {
            if (
                error instanceof McpError &&
                error.reason === 'invalid_confirmation'
            ) {
                throw invalidState(
                    'requestState was already used; call again without it'
                );
            }
            throw error;
        }
    }

    private static readResponses(value: unknown): Record<string, unknown> {
        if (value === undefined) return {};
        if (
            typeof value !== 'object' ||
            value === null ||
            Array.isArray(value)
        ) {
            throw new McpError(
                'invalid_params',
                'inputResponses must be an object keyed by input request'
            );
        }
        return value as Record<string, unknown>;
    }
}

/** Returns the answer once if present, else ends the call with the question and fresh state */
export function approvalElicitor(
    call: ApprovalCall,
    answered: {prompt: string; response: unknown} | undefined
): OperateElicit {
    let pending = answered;
    const elicit: OperateElicit = async (prompt) => {
        const asked = promptDigest(prompt);
        const answer = pending;
        pending = undefined;
        if (
            answer &&
            answer.prompt === asked &&
            answer.response !== undefined
        ) {
            return readElicitationAnswer(asElicitationResult(answer.response));
        }
        throw new InputRequiredSignal(
            {
                [APPROVAL_INPUT_KEY]: {
                    method: 'elicitation/create',
                    params: {
                        mode: 'form',
                        ...buildElicitationParams(prompt.message, {
                            allowRemember: prompt.allowRemember,
                            longestRemember: prompt.longestRemember,
                            protocolVersion: call.protocolVersion
                        })
                    }
                }
            },
            signState(call, asked)
        );
    };
    return Object.assign(elicit, {
        answersRetry: answered?.response !== undefined
    });
}

// MCP session state; routes later client messages (answers, cancels) to the waiting call

import {randomUUID} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {incrementCounter} from '@platform/observability/Observability';
import {mcpElicitations} from '@platform/redis/services/redisServices.service';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';
import {getLogger} from '@platform/shared/services/logging/logger';

import {AI_ASSISTANT_METRIC} from '../../types/aiAssistantMetrics.types';
import {
    asElicitationResult,
    bindingOf,
    CANCEL,
    callWaitId,
    describeError,
    isCallWait,
    waiterKey
} from '../../utils/aiAssistantMcpSessions.util';

import type {
    McpElicitationDelivery,
    McpElicitationsPort
} from '@platform/redis/ports';
import type {
    ElicitationOwner,
    ElicitationResult,
    TrackedCall
} from '../../types/aiAssistantMcpSessions.types';

interface McpClientCapabilities {
    elicitation: boolean;
}

interface LocalWaiter {
    resolve: (value: ElicitationResult) => void;
    timer: NodeJS.Timeout;
}

function sessionTtlMs(): number {
    return tuning.mcp.sessionTtlMin * 60_000;
}

/** Pairs prompts with answers per instance; promises are local, the rest is in the store */
export class ElicitationBroker {
    private readonly logger = getLogger('mcpSessions');
    readonly #store: McpElicitationsPort;
    readonly #instanceId: string;
    readonly #waiters = new Map<string, LocalWaiter>();
    readonly #calls = new Map<string, AbortController>();
    #listening: Promise<void> | undefined;

    constructor(store: McpElicitationsPort, instanceId: string) {
        this.#store = store;
        this.#instanceId = instanceId;
    }

    /** The new session id, or undefined when the session cap is reached. */
    async createSession(
        owner: ElicitationOwner,
        capabilities: McpClientCapabilities,
        id: string = randomUUID()
    ): Promise<string | undefined> {
        const created = await this.#store.createSession(
            {
                id,
                binding: bindingOf(owner),
                organizationId: owner.organizationId ?? null,
                elicitation: capabilities.elicitation
            },
            {ttlMs: sessionTtlMs(), maxSessions: tuning.mcp.maxSessions}
        );
        if (created) return id;
        incrementCounter(AI_ASSISTANT_METRIC.mcpSessionLimitReached);
        return undefined;
    }

    /** True while the owner's session exists; throws when unknown so callers can say try again */
    async isLiveSession(id: string, owner: ElicitationOwner): Promise<boolean> {
        const session = await this.#store.getSession(id, sessionTtlMs());
        return session?.binding === bindingOf(owner);
    }

    /** Only for the owner, and never when the store cannot say. */
    async supportsElicitation(
        id: string | undefined,
        owner: ElicitationOwner
    ): Promise<boolean> {
        if (!id) return false;
        try {
            const session = await this.#store.getSession(id, sessionTtlMs());
            return (
                session?.binding === bindingOf(owner) &&
                session.elicitation === true
            );
        } catch (error) {
            this.logger.warn(
                'elicitation session unreadable, not prompting: %s',
                describeError(error)
            );
            return false;
        }
    }

    /** Registers the prompt before sending so no answer beats its wait; timeout means cancel */
    async openElicitation(
        sessionId: string,
        owner: ElicitationOwner,
        requestId: string
    ): Promise<{answer: Promise<ElicitationResult>} | undefined> {
        if (!(await this.supportsElicitation(sessionId, owner)))
            return undefined;
        const timeoutMs = tuning.mcp.elicitTimeoutSec * 1000;
        const answer = this.#waitLocally(
            sessionId,
            owner,
            requestId,
            timeoutMs
        );
        try {
            await this.#listen();
            await this.#store.registerWait({
                sessionId,
                requestId,
                binding: bindingOf(owner),
                organizationId: owner.organizationId ?? null,
                instanceId: this.#instanceId,
                expiresAtMs: Date.now() + timeoutMs
            });
        } catch (error) {
            this.logger.warn(
                'elicitation wait not stored, not prompting: %s',
                describeError(error)
            );
            await this.cancel(sessionId, owner, requestId);
            return undefined;
        }
        return {answer};
    }

    // Feeds a client's answer to the waiting call on any instance; false if none was waiting
    async settle(
        sessionId: string | undefined,
        owner: ElicitationOwner,
        requestId: string,
        result: unknown
    ): Promise<boolean> {
        if (!sessionId || isCallWait(requestId)) return false;
        const wait = await this.#store.takeWait({
            sessionId,
            requestId,
            binding: bindingOf(owner)
        });
        if (!wait) return false;
        const answer = asElicitationResult(result);
        if (wait.instanceId === this.#instanceId) {
            return this.#resolveLocal(sessionId, requestId, answer);
        }
        return this.#store.deliver({
            instanceId: wait.instanceId,
            sessionId,
            requestId,
            result: answer
        });
    }

    /** Makes a running request cancellable from any instance; if unregistered it just runs */
    async trackCall(
        sessionId: string,
        owner: ElicitationOwner,
        requestId: string | number
    ): Promise<TrackedCall> {
        const waitId = callWaitId(requestId);
        const key = waiterKey(sessionId, waitId);
        const controller = new AbortController();
        this.#calls.set(key, controller);
        const release = async () => {
            if (this.#calls.get(key) === controller) this.#calls.delete(key);
            await this.#forgetWait(sessionId, owner, waitId);
        };
        try {
            await this.#listen();
            await this.#store.registerWait({
                sessionId,
                requestId: waitId,
                binding: bindingOf(owner),
                organizationId: owner.organizationId ?? null,
                instanceId: this.#instanceId,
                expiresAtMs: Date.now() + tuning.mcp.toolTimeoutSec * 1000
            });
        } catch (error) {
            this.logger.warn(
                'call not registered for cancellation, it runs to the end: %s',
                describeError(error)
            );
        }
        return {signal: controller.signal, release};
    }

    /** Stops the owner's running request, wherever it runs. */
    async cancelCall(
        sessionId: string,
        owner: ElicitationOwner,
        requestId: string | number,
        reason: string
    ): Promise<boolean> {
        const waitId = callWaitId(requestId);
        const wait = await this.#store.takeWait({
            sessionId,
            requestId: waitId,
            binding: bindingOf(owner)
        });
        if (!wait) return false;
        if (wait.instanceId === this.#instanceId) {
            return this.#abortLocal(sessionId, waitId, reason);
        }
        return this.#store.deliver({
            instanceId: wait.instanceId,
            sessionId,
            requestId: waitId,
            result: {action: 'cancel', content: {reason}}
        });
    }

    // Abandons a request nobody can answer so it does not hold its slot until timeout
    async cancel(
        sessionId: string,
        owner: ElicitationOwner,
        requestId: string
    ): Promise<void> {
        this.#resolveLocal(sessionId, requestId, CANCEL);
        await this.#forgetWait(sessionId, owner, requestId);
    }

    /** Drops a session and cancels its waits on any instance; owner-scoped */
    async deleteSession(id: string, owner: ElicitationOwner): Promise<boolean> {
        const waits = await this.#store.deleteSession(id, bindingOf(owner));
        if (waits === null) return false;
        for (const wait of waits) {
            if (wait.instanceId === this.#instanceId) {
                this.#settleLocal(wait.sessionId, wait.requestId, CANCEL);
                continue;
            }
            await this.#store.deliver({...wait, result: CANCEL});
        }
        return true;
    }

    /** Releases every local waiter unapproved, as a process exit would. */
    cancelAllLocal(): void {
        for (const waiter of this.#waiters.values()) {
            clearTimeout(waiter.timer);
            waiter.resolve(CANCEL);
        }
        this.#waiters.clear();
        for (const controller of this.#calls.values()) controller.abort();
        this.#calls.clear();
    }

    #listen(): Promise<void> {
        this.#listening ??= this.#store
            .onDelivery(this.#instanceId, (delivery) => this.#receive(delivery))
            .catch((error: unknown) => {
                this.#listening = undefined;
                throw error;
            });
        return this.#listening;
    }

    #receive(delivery: McpElicitationDelivery): void {
        this.#settleLocal(
            delivery.sessionId,
            delivery.requestId,
            asElicitationResult(delivery.result)
        );
    }

    // A wait is either a prompt (answered) or a call (aborted on any message).
    #settleLocal(
        sessionId: string,
        requestId: string,
        answer: ElicitationResult
    ): boolean {
        if (!isCallWait(requestId)) {
            return this.#resolveLocal(sessionId, requestId, answer);
        }
        const reason = answer.content?.reason;
        return this.#abortLocal(
            sessionId,
            requestId,
            typeof reason === 'string' ? reason : 'session ended'
        );
    }

    #abortLocal(sessionId: string, waitId: string, reason: string): boolean {
        const key = waiterKey(sessionId, waitId);
        const controller = this.#calls.get(key);
        if (!controller) return false;
        this.#calls.delete(key);
        controller.abort(reason);
        return true;
    }

    #waitLocally(
        sessionId: string,
        owner: ElicitationOwner,
        requestId: string,
        timeoutMs: number
    ): Promise<ElicitationResult> {
        return new Promise<ElicitationResult>((resolve) => {
            const timer = setTimeout(() => {
                void this.cancel(sessionId, owner, requestId);
            }, timeoutMs);
            timer.unref?.();
            this.#waiters.set(waiterKey(sessionId, requestId), {
                resolve,
                timer
            });
        });
    }

    async #forgetWait(
        sessionId: string,
        owner: ElicitationOwner,
        requestId: string
    ): Promise<void> {
        try {
            await this.#store.takeWait({
                sessionId,
                requestId,
                binding: bindingOf(owner)
            });
        } catch (error) {
            this.logger.warn(
                'elicitation wait not removed; it expires on its own: %s',
                describeError(error)
            );
        }
    }

    #resolveLocal(
        sessionId: string,
        requestId: string,
        answer: ElicitationResult
    ): boolean {
        const key = waiterKey(sessionId, requestId);
        const waiter = this.#waiters.get(key);
        if (!waiter) return false;
        this.#waiters.delete(key);
        clearTimeout(waiter.timer);
        waiter.resolve(answer);
        return true;
    }
}

/** Where the MCP routes get this process's elicitation broker. */
interface ElicitationBrokerSource {
    elicitationBroker(): ElicitationBroker;
}

/** Owns this process's broker; built on first use, after boot installed the consent store. */
@Injectable()
export class McpSessions implements ElicitationBrokerSource {
    private broker: ElicitationBroker | undefined;

    /** This process's broker, over whichever consent store boot installed. */
    public elicitationBroker(): ElicitationBroker {
        this.broker ??= new ElicitationBroker(mcpElicitations, getInstanceId());
        return this.broker;
    }

    /** Test seam: every local waiter is released, as a restart would. */
    public _resetSessionsForTest(): void {
        this.broker?.cancelAllLocal();
        this.broker = undefined;
    }
}

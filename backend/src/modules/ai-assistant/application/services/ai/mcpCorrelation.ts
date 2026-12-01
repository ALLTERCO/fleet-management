// One id on all audit rows of a tool call, via AsyncLocalStorage as rows are written deep

import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

import type {TraceContext} from '../../types/aiAssistantMcpCorrelation.types';

interface CallContext {
    correlationId: string;
    trace?: TraceContext;
}

/** What McpCorrelation offers: run a tool call in its context, and read it back. */
interface McpCorrelationContract {
    withCallContext<T>(call: CallContext, fn: () => Promise<T>): Promise<T>;
    currentCorrelationId(): string | undefined;
    currentTraceContext(): TraceContext | undefined;
}

/** The call-context store one MCP tool call runs in; one instance, built by Nest. */
@Injectable()
export class McpCorrelation implements McpCorrelationContract {
    private readonly storage = new AsyncLocalStorage<CallContext>();

    /** Runs `fn` with every audit row inside it tagged with this call. */
    public withCallContext<T>(
        call: CallContext,
        fn: () => Promise<T>
    ): Promise<T> {
        return this.storage.run(call, fn);
    }

    /** The current call's id, or undefined outside a tool call. */
    public currentCorrelationId(): string | undefined {
        return this.storage.getStore()?.correlationId;
    }

    /** The trace the current call joined, when its caller sent a valid one. */
    public currentTraceContext(): TraceContext | undefined {
        return this.storage.getStore()?.trace;
    }
}

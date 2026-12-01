// One span per MCP request, exported over OTLP when a collector is configured.
// Without one the API's no-op tracer makes every call free.

import {
    context,
    createTraceState,
    type Span,
    SpanKind,
    SpanStatusCode,
    trace
} from '@opentelemetry/api';

import {observabilityTracing} from './ports/tracing.slot';

import type {ObservabilityTracing} from './observabilityTracing.service';

const TRACER_NAME = 'fleet-manager/mcp';

type Api = ObservabilityTracing;

/** Starts the exporter when OTEL_* names a collector; true when it started. */
export function startTracing(
    ...args: Parameters<Api['startTracing']>
): boolean {
    return observabilityTracing().startTracing(...args);
}

/** Flushes buffered spans; safe to call when tracing never started. */
export async function stopTracing(
    ...args: Parameters<Api['stopTracing']>
): Promise<void> {
    await observabilityTracing().stopTracing(...args);
}

export interface McpSpanParent {
    traceId: string;
    parentId: string;
    flags: string;
    tracestate?: string;
}

export interface McpSpanRequest {
    method: string;
    toolName?: string;
    protocolVersion?: string;
    parent?: McpSpanParent;
}

export interface McpSpan {
    end(outcome: {failed: boolean; errorType?: string}): void;
}

// The client's validated W3C context, so Fleet's span joins its trace.
function parentContext(parent: McpSpanParent | undefined) {
    if (!parent) return context.active();
    return trace.setSpanContext(context.active(), {
        traceId: parent.traceId,
        spanId: parent.parentId,
        traceFlags: Number.parseInt(parent.flags, 16),
        isRemote: true,
        traceState: parent.tracestate
            ? createTraceState(parent.tracestate)
            : undefined
    });
}

/** Names follow the OpenTelemetry MCP conventions: "<method> <tool>". */
export function startMcpSpan(request: McpSpanRequest): McpSpan {
    const name = request.toolName
        ? `${request.method} ${request.toolName}`
        : request.method;
    const span: Span = trace.getTracer(TRACER_NAME).startSpan(
        name,
        {
            kind: SpanKind.SERVER,
            attributes: {
                'mcp.method.name': request.method,
                ...(request.toolName
                    ? {'gen_ai.tool.name': request.toolName}
                    : {}),
                ...(request.protocolVersion
                    ? {'mcp.protocol.version': request.protocolVersion}
                    : {})
            }
        },
        parentContext(request.parent)
    );
    let ended = false;
    return {
        end({failed, errorType}) {
            if (ended) return;
            ended = true;
            if (failed) {
                span.setStatus({code: SpanStatusCode.ERROR});
                if (errorType) span.setAttribute('error.type', errorType);
            }
            span.end();
        }
    };
}

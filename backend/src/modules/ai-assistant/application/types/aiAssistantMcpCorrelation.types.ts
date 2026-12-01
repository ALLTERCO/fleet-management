/** A caller's W3C Trace Context (https://www.w3.org/TR/trace-context/). */
export interface TraceContext {
    traceId: string;
    parentId: string;
    flags: string;
    tracestate?: string;
}

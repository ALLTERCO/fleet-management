// What audit asks other modules. An abstract class, so it is also its Nest
// token; app's ports module fills it with an adapter.

/** The call an audit row is written inside; integrations-ai owns it. */
export abstract class AuditCallContext {
    /** The MCP tool call running now; undefined outside one. */
    public abstract correlationId(): string | undefined;
}

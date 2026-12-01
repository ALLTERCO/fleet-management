// Stable machine-readable tool errors so agents recover on the code; matches 04-mcp-toolsets.md

export type McpReason =
    | 'not_authenticated'
    | 'permission_denied'
    | 'method_not_found'
    | 'method_not_read_only'
    | 'method_not_write'
    | 'namespace_not_allowed'
    | 'escape_hatch'
    // Hands out a secret, which would land in the AI provider's transcript.
    | 'issues_secret'
    | 'effect_depends_on_input'
    | 'sensitive_namespace'
    | 'read_only_mode'
    | 'client_not_allowed'
    // A person must approve this write on the Fleet UI or in a client prompt.
    | 'human_approval_required'
    | 'mcp_disabled'
    | 'rate_limited'
    | 'invalid_params'
    | 'invalid_confirmation'
    | 'audit_unavailable'
    | 'operation_unavailable'
    // The server stopped waiting. The work may still be in flight, so this is
    // never retryable for a write.
    | 'timeout'
    | 'unknown_tool'
    | 'parse_error'
    | 'invalid_request'
    | 'session_not_found'
    | 'resource_not_found'
    // The client withdrew the request; nothing more is sent for it.
    | 'cancelled'
    // An HTTP header disagrees with the body it mirrors, or is missing.
    | 'header_mismatch'
    | 'unsupported_protocol_version'
    // A multi round-trip retry carried state this server cannot accept.
    | 'invalid_request_state'
    // The request needs a capability or extension the client did not declare.
    | 'missing_required_client_capability';

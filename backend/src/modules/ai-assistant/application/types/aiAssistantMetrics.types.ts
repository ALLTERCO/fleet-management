/** The metric names the ai-assistant module reports through the observability counters. */
export const AI_ASSISTANT_METRIC = {
    mcpEventJournalBatchRetried: 'mcp_event_journal_batch_retried',
    mcpEventJournalCaptureShed: 'mcp_event_journal_capture_shed',
    mcpEventJournalDebugRefreshErrors: 'mcp_event_journal_debug_refresh_errors',
    mcpEventJournalDeviceCaptureDropped:
        'mcp_event_journal_device_capture_dropped',
    mcpEventJournalPruneErrors: 'mcp_event_journal_prune_errors',
    mcpEventJournalResourceCaptureDropped:
        'mcp_event_journal_resource_capture_dropped',
    mcpSessionLimitReached: 'mcp_session_limit_reached',
    mcpTokenSelfApprovalTotal: 'mcp_token_self_approval_total'
} as const;

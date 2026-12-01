export type CoverageDisposition =
    | 'mcp_catalog_method'
    | 'mcp_transport'
    | 'mcp_discovery'
    | 'mcp_polling_equivalent'
    | 'external_callback'
    | 'protocol_adapter'
    | 'browser_ui'
    | 'static_asset'
    | 'operational_endpoint'
    | 'identity_session'
    | 'catalog_excluded_internal'
    | 'development_only';

export interface CoverageDecision {
    disposition: CoverageDisposition;
    tool?: string;
    method?: string;
    rationale: string;
    action: string;
}

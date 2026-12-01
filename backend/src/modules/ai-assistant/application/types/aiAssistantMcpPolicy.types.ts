export interface CatalogEntry {
    id: string;
    namespace: string;
    fullMethod: string;
    description?: string;
    namespaceDescription?: string;
    namespaceKind: 'device' | 'fleet-manager';
    escapeHatch?: boolean;
    paramsSchema?: unknown;
    permission: {component?: string; operation?: string};
    safety: {
        readOnlyHint: boolean;
        destructiveHint: boolean;
        effectDependsOnInput?: boolean;
    };
}

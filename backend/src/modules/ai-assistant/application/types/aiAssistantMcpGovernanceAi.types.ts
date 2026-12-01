/** How a yes binds: graph digest, none (never remembered), or params naming the automation */
export type AutomationBinding = readonly string[] | 'graph' | 'none';

/** What a catalog entry says about a method, as far as approval tiers go. */
export interface ApprovalCatalogFacts {
    id: string;
    namespace: string;
    namespaceKind: 'device' | 'fleet-manager';
    safety: {destructiveHint: boolean};
}

/** One allowed param value; anything that does not fit asks a person. */
export type ValueSpec =
    | {kind: 'bool'}
    | {kind: 'int'; min: number; max: number}
    | {kind: 'string'; maxLength: number; nullable?: boolean}
    | {kind: 'list'; of: ValueSpec; maxItems: number; minItems?: number};

/** What routine mode may let through for one method. */
export interface RoutineRule {
    /** The only top-level params the call may carry, each with its value rule. */
    values: Readonly<Record<string, ValueSpec>>;
    /** For a `patch` param: the only fields it may change, with their rules. */
    patch?: Readonly<Record<string, ValueSpec>>;
}

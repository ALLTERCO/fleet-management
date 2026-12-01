import type {McpRoleKey} from '@contracts/authzCatalog';

/** A role that is not a persona; kept apart from no role so a typo reaches nothing */
export type McpRoleSelection = McpRole | 'invalid' | null;

export type McpRole = McpRoleKey;

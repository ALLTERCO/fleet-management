// API types for mcp_approval.*: the "stop asking" answers a person gave an AI
// agent over MCP, listed and taken back.

import {DescribeBuilder, type DescribeOutput} from './_describe';
import {listResponseSchema} from './_shared';

import type {JsonSchema} from './_schema';

export const MCP_APPROVAL_LIST_SCOPES = ['mine', 'organization'] as const;
export type McpApprovalListScope = (typeof MCP_APPROVAL_LIST_SCOPES)[number];

export interface McpApprovalListParams {
    /** `organization` needs the organization-settings permission. */
    scope?: McpApprovalListScope;
    limit?: number;
    offset?: number;
}

export const MCP_APPROVAL_LIST_PARAMS_SCHEMA: JsonSchema = {
    type: 'object',
    properties: {
        scope: {type: 'string', enum: [...MCP_APPROVAL_LIST_SCOPES]},
        limit: {type: 'integer', minimum: 1, maximum: 1000},
        offset: {type: 'integer', minimum: 0}
    },
    additionalProperties: false
};

export interface McpApprovalRevokeParams {
    id: string;
}

export const MCP_APPROVAL_REVOKE_PARAMS_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['id'],
    properties: {id: {type: 'string', pattern: '^[0-9a-f]{64}$'}},
    additionalProperties: false
};

export interface McpApprovalEntry {
    id: string;
    userId: string;
    username: string;
    method: string;
    subject: string;
    scope: 'ttl' | 'forever';
    grantedAt: string;
    expiresAt: string;
}

const MCP_APPROVAL_ENTRY_SCHEMA: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
        'id',
        'userId',
        'username',
        'method',
        'subject',
        'scope',
        'grantedAt',
        'expiresAt'
    ],
    properties: {
        id: {type: 'string', pattern: '^[0-9a-f]{64}$'},
        userId: {type: 'string'},
        username: {type: 'string'},
        method: {type: 'string'},
        subject: {type: 'string'},
        scope: {type: 'string', enum: ['ttl', 'forever']},
        grantedAt: {type: 'string', format: 'date-time'},
        expiresAt: {type: 'string', format: 'date-time'}
    }
};

export const MCP_ROUTINE_MODE_ACTIONS = [
    'enable',
    'disable',
    'block',
    'unblock'
] as const;
export type McpRoutineModeAction = (typeof MCP_ROUTINE_MODE_ACTIONS)[number];

// The id of one AI key: a scoped key's token id, or an MCP sign-in's
// `oauth-client:<client>:<user>`. Named keyId, not credentialId, because the
// audit trail hides every param whose name says "credential".
const MCP_KEY_ID_SCHEMA: JsonSchema = {
    type: 'string',
    minLength: 1,
    maxLength: 256
};

export interface McpRoutineModeGetParams {
    keyId: string;
}

export const MCP_ROUTINE_MODE_GET_PARAMS_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['keyId'],
    properties: {keyId: MCP_KEY_ID_SCHEMA},
    additionalProperties: false
};

export interface McpRoutineModeSetParams {
    keyId: string;
    action: McpRoutineModeAction;
    /** For `enable`: minutes, at most `maxMinutes` of the status. Default: the most. */
    durationMin?: number;
}

export const MCP_ROUTINE_MODE_SET_PARAMS_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['keyId', 'action'],
    properties: {
        keyId: MCP_KEY_ID_SCHEMA,
        action: {type: 'string', enum: [...MCP_ROUTINE_MODE_ACTIONS]},
        durationMin: {type: 'integer', minimum: 1, maximum: 100000}
    },
    additionalProperties: false
};

export interface McpRoutineModeStatus {
    /** On now: reversible tier B writes by this key run without a prompt. */
    enabled: boolean;
    /** A tenant admin switched it off for this key; the owner cannot switch it on. */
    blocked: boolean;
    startedAt?: string;
    expiresAt?: string;
    /** Declined prompts in a row; at `maxDeclines` the mode ends. */
    declines: number;
    maxDeclines: number;
    /** The longest `enable` may ask for. */
    maxMinutes: number;
    /** The caller owns this key (computed by the backend rule that enforces it). */
    isOwner: boolean;
    /** The caller may switch it on now (owner, and no admin block). */
    canEnable: boolean;
    /** The caller may switch it off (owner or organization manager). */
    canDisable: boolean;
    /** The caller may block and unblock it (organization manager). */
    canBlock: boolean;
}

const MCP_ROUTINE_MODE_STATUS_SCHEMA: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
        'enabled',
        'blocked',
        'declines',
        'maxDeclines',
        'maxMinutes',
        'isOwner',
        'canEnable',
        'canDisable',
        'canBlock'
    ],
    properties: {
        enabled: {type: 'boolean'},
        blocked: {type: 'boolean'},
        startedAt: {type: 'string', format: 'date-time'},
        expiresAt: {type: 'string', format: 'date-time'},
        declines: {type: 'integer', minimum: 0},
        maxDeclines: {type: 'integer', minimum: 1},
        maxMinutes: {type: 'integer', minimum: 1},
        isOwner: {type: 'boolean'},
        canEnable: {type: 'boolean'},
        canDisable: {type: 'boolean'},
        canBlock: {type: 'boolean'}
    }
};

export interface McpApprovalRevokeResult {
    revoked: boolean;
}

const MCP_APPROVAL_REVOKE_RESPONSE_SCHEMA: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['revoked'],
    properties: {revoked: {type: 'boolean'}}
};

const SELF_OR_ORG_ADMIN = {
    note: 'own approvals; an organization-settings manager reaches the organization'
};

export const MCP_APPROVAL_DESCRIBE: DescribeOutput = new DescribeBuilder(
    'mcp_approval',
    {
        kind: 'fleet-manager',
        description:
            'List and revoke the remembered approvals a person gave AI agents over MCP.'
    }
)
    .registerMethod('List', {
        safety: {operation: 'read'},
        params: MCP_APPROVAL_LIST_PARAMS_SCHEMA,
        response: listResponseSchema(MCP_APPROVAL_ENTRY_SCHEMA),
        permission: SELF_OR_ORG_ADMIN,
        description:
            'List live remembered approvals: your own, or with scope "organization" everyone\'s in your organization.'
    })
    .registerMethod('Revoke', {
        safety: {operation: 'delete', idempotent: true, destructive: false},
        params: MCP_APPROVAL_REVOKE_PARAMS_SCHEMA,
        response: MCP_APPROVAL_REVOKE_RESPONSE_SCHEMA,
        permission: SELF_OR_ORG_ADMIN,
        description:
            'Revoke one remembered approval, so the next matching AI action asks a person again. revoked is false when no such approval is yours to revoke.'
    })
    .registerMethod('GetRoutineMode', {
        safety: {operation: 'read'},
        params: MCP_ROUTINE_MODE_GET_PARAMS_SCHEMA,
        response: MCP_ROUTINE_MODE_STATUS_SCHEMA,
        permission: {
            note: 'the key owner, or an organization-settings manager; never an AI key'
        },
        description:
            'Whether routine mode is on for one AI key, until when, and its limits.'
    })
    .registerMethod('SetRoutineMode', {
        safety: {operation: 'update', idempotent: true, destructive: false},
        params: MCP_ROUTINE_MODE_SET_PARAMS_SCHEMA,
        response: MCP_ROUTINE_MODE_STATUS_SCHEMA,
        permission: {
            note: "enable: the key owner. disable: the owner or an organization-settings manager. block and unblock: an organization-settings manager. Only in a person's own session, never with a key."
        },
        description:
            "Routine mode lets one AI key run a fixed list of writes without a prompt for a limited time: device on, off, level and position controls, and name and layout edits. Only a person's own session can set it, never a key. It never covers other device methods (settings, scripts, firmware, network) or sensitive, credential or automation writes. It ends at its deadline, after repeated declined prompts, or when switched off. A block by an organization manager stops the owner from switching it on again."
    })
    .build();

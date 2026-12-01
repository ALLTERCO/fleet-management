// permission.* — organization administrators and identity policies.

import {DescribeBuilder, type DescribeOutput} from './_describe';
import {listResponseSchema} from './_shared';

import type {JsonSchema} from './_schema';

// The list envelope with fixed limit/offset/has_more — this call never pages.
const RESP_ADMINISTRATORS = listResponseSchema({
    type: 'object',
    required: ['userId', 'roles'],
    additionalProperties: false,
    properties: {
        userId: {type: 'string'},
        preferredLoginName: {type: 'string'},
        organizationId: {type: 'string'},
        organizationName: {type: 'string'},
        roles: {type: 'array', items: {type: 'string'}},
        creationDate: {type: 'string', format: 'date-time'}
    }
});

// Each value is a raw Zitadel settings payload; null means that one fetch
// failed, which is deliberately distinct from an empty config.
const ZITADEL_SETTING: JsonSchema = {
    anyOf: [{type: 'object', additionalProperties: true}, {type: 'null'}]
};

const RESP_IDENTITY_POLICIES: JsonSchema = {
    type: 'object',
    required: [
        'login',
        'passwordComplexity',
        'passwordExpiry',
        'lockout',
        'security',
        'branding',
        'identityProviders'
    ],
    additionalProperties: false,
    properties: {
        login: ZITADEL_SETTING,
        passwordComplexity: ZITADEL_SETTING,
        passwordExpiry: ZITADEL_SETTING,
        lockout: ZITADEL_SETTING,
        security: ZITADEL_SETTING,
        branding: ZITADEL_SETTING,
        identityProviders: {
            anyOf: [
                {
                    type: 'array',
                    items: {type: 'object', additionalProperties: true}
                },
                {type: 'null'}
            ]
        }
    }
};

const EMPTY_PARAMS: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {}
};
export const PERMISSION_EMPTY_PARAMS: JsonSchema = EMPTY_PARAMS;

const SUPER_ADMIN: {note: string} = {
    note: 'provider-support-only — instance-wide Zitadel state'
};

export const PERMISSION_DESCRIBE: DescribeOutput = new DescribeBuilder(
    'permission',
    {
        kind: 'fleet-manager',
        description:
            'Organization administrators and identity policies from Zitadel. Rights come from Fleet assignments.'
    }
)
    .registerMethod('ListAdministrators', {
        safety: {operation: 'read'},
        params: EMPTY_PARAMS,
        response: RESP_ADMINISTRATORS,
        permission: SUPER_ADMIN,
        description:
            'permission.ListAdministrators — list users with administrator role on the resolved organization.'
    })
    .registerMethod('GetIdentityPolicies', {
        safety: {operation: 'read'},
        params: EMPTY_PARAMS,
        response: RESP_IDENTITY_POLICIES,
        permission: SUPER_ADMIN,
        description:
            'permission.GetIdentityPolicies — read Zitadel identity (login/lockout/password) policies.'
    })
    .build();

/** Public API types for the `organization.*` namespace. */

import {DescribeBuilder, type DescribeOutput} from './_describe';
import {METADATA_SCHEMA} from './_shared';
import {ALERT_SEVERITIES, type AlertSeverity} from './alert';
import {GROUP_MEMBER_SUBJECT_TYPES, GROUP_TYPES} from './group';
import {
    LOCATION_KINDS,
    LOCATION_SUBJECT_TYPES,
    type LocationKind
} from './location';
import {TAG_SUBJECT_TYPES} from './tag';

import type {JsonSchema} from './_schema';

export interface OrganizationProfile {
    id: string;
    name: string | null;
    displayName: string | null;
    countryCode: string | null;
    /** Resolved by Fleet to UTC when the stored organization value is unset. */
    timezoneDefault: string;
    /** Resolved by Fleet to en-US when the stored organization value is unset. */
    localeDefault: string;
    currencyDefault: string | null;
    unitSystemDefault: 'metric' | 'imperial' | null;
    /** 1-3 letters/digits shown as the sidebar mark; null = product default. */
    brandInitials: string | null;
    /** Palette token key (e.g. 'teal') or #RRGGBB hex; null = default accent. */
    brandColor: string | null;
    metadata: Record<string, unknown>;
}

export type OrganizationProfilePatch = Partial<
    Pick<
        OrganizationProfile,
        | 'displayName'
        | 'countryCode'
        | 'currencyDefault'
        | 'unitSystemDefault'
        | 'brandInitials'
        | 'brandColor'
        | 'metadata'
    >
> & {timezoneDefault?: string | null; localeDefault?: string | null};

export interface OrganizationDefaults {
    /** Resolved by Fleet to UTC when the stored organization value is unset. */
    timezoneDefault: string;
    /** Resolved by Fleet to en-US when the stored organization value is unset. */
    localeDefault: string;
}

export interface OrganizationExportJob {
    id: string;
    state: 'queued' | 'preparing' | 'ready' | 'failed' | 'expired' | 'revoked';
    requestedAt: string;
    expiresAt: string | null;
    failureCode: string | null;
}

export const ORGANIZATION_REQUEST_EXPORT_PARAMS: JsonSchema = {
    type: 'object',
    required: ['idempotencyKey'],
    additionalProperties: false,
    properties: {
        idempotencyKey: {
            type: 'string',
            minLength: 8,
            maxLength: 128,
            pattern: '^[A-Za-z0-9_-]+$',
            examples: ['export-request-example']
        }
    }
};
export const ORGANIZATION_GET_EXPORT_PARAMS: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
        exportId: {
            type: 'string',
            format: 'uuid',
            pattern:
                '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
            examples: ['11111111-1111-4111-8111-111111111111']
        }
    }
};
const EXPORT_JOB_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['id', 'state', 'requestedAt', 'expiresAt', 'failureCode'],
    additionalProperties: false,
    properties: {
        id: {type: 'string', format: 'uuid'},
        state: {
            type: 'string',
            enum: [
                'queued',
                'preparing',
                'ready',
                'failed',
                'expired',
                'revoked'
            ]
        },
        requestedAt: {type: 'string', format: 'date-time'},
        expiresAt: {type: ['string', 'null'], format: 'date-time'},
        failureCode: {type: ['string', 'null']}
    }
};

export interface OrganizationDeletionRequest {
    id: string;
    organizationId: string;
    kind: 'organization_deletion';
    scopeVersion: 1 | 2;
    state:
        | 'pending'
        | 'cancelled'
        | 'deleting'
        | 'awaiting_handlers'
        | 'active_data_deleted';
    stage?: 'pending_sql' | 'sql_core_deleted' | 'active_data_deleted';
    backupDisposition?: 'pending_policy';
    failureCode?: string | null;
    waitingFor?:
        | 'journal'
        | 'writers'
        | 'archives'
        | 'provider'
        | 'redis'
        | null;
    requestedBy: string;
    requestedAt: string;
    cancelledBy: string | null;
    cancelledAt: string | null;
}

export const ORGANIZATION_DELETION_OWNER_PARAMS: JsonSchema = {
    type: 'object',
    properties: {userId: {type: 'string', minLength: 1, maxLength: 120}},
    required: ['userId'],
    additionalProperties: false
};

export interface OrganizationRequestDeletionParams {
    idempotencyKey: string;
    confirmation: 'DELETE_ORGANIZATION_IRREVERSIBLY';
    organizationName: string;
    scopeVersion: 2;
}

export interface OrganizationListDeletionRequestsParams {
    limit?: number;
    cursor?: string;
}

export interface OrganizationDeletionRequestList {
    requests: OrganizationDeletionRequest[];
    nextCursor: string | null;
}

const DELETION_REQUEST_ID_SCHEMA: JsonSchema = {
    type: 'string',
    format: 'uuid',
    examples: ['11111111-1111-4111-8111-111111111111'],
    pattern:
        '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
};

export const ORGANIZATION_REQUEST_DELETION_PARAMS: JsonSchema = {
    type: 'object',
    required: [
        'idempotencyKey',
        'confirmation',
        'scopeVersion',
        'organizationName'
    ],
    additionalProperties: false,
    properties: {
        idempotencyKey: {
            type: 'string',
            minLength: 8,
            maxLength: 128,
            pattern: '^[A-Za-z0-9_-]+$',
            examples: ['deletion-request-example']
        },
        confirmation: {
            type: 'string',
            enum: ['DELETE_ORGANIZATION_IRREVERSIBLY']
        },
        organizationName: {type: 'string', minLength: 1, maxLength: 300},
        scopeVersion: {type: 'integer', enum: [2]}
    }
};

export const ORGANIZATION_LIST_DELETION_REQUESTS_PARAMS: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
        limit: {type: 'integer', minimum: 1, maximum: 100},
        cursor: DELETION_REQUEST_ID_SCHEMA
    }
};

export const ORGANIZATION_CANCEL_DELETION_REQUEST_PARAMS: JsonSchema = {
    type: 'object',
    required: ['requestId'],
    additionalProperties: false,
    properties: {requestId: DELETION_REQUEST_ID_SCHEMA}
};

const DELETION_REQUEST_SCHEMA: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
        'id',
        'organizationId',
        'kind',
        'scopeVersion',
        'state',
        'requestedBy',
        'requestedAt',
        'cancelledBy',
        'cancelledAt'
    ],
    properties: {
        id: DELETION_REQUEST_ID_SCHEMA,
        organizationId: {type: 'string'},
        kind: {type: 'string', enum: ['organization_deletion']},
        scopeVersion: {type: 'integer', enum: [1, 2]},
        state: {
            type: 'string',
            enum: [
                'pending',
                'cancelled',
                'deleting',
                'awaiting_handlers',
                'active_data_deleted'
            ]
        },
        stage: {
            type: 'string',
            enum: ['pending_sql', 'sql_core_deleted', 'active_data_deleted']
        },
        backupDisposition: {type: 'string', enum: ['pending_policy']},
        failureCode: {type: ['string', 'null']},
        waitingFor: {
            type: ['string', 'null'],
            enum: ['journal', 'writers', 'archives', 'provider', 'redis', null]
        },
        requestedBy: {type: 'string'},
        requestedAt: {type: 'string', format: 'date-time'},
        cancelledBy: {type: ['string', 'null']},
        cancelledAt: {type: ['string', 'null'], format: 'date-time'}
    }
};

const DELETION_REQUEST_LIST_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['requests', 'nextCursor'],
    additionalProperties: false,
    properties: {
        requests: {
            type: 'array',
            maxItems: 100,
            items: DELETION_REQUEST_SCHEMA
        },
        nextCursor: {...DELETION_REQUEST_ID_SCHEMA, type: ['string', 'null']}
    }
};

export interface LocationKindDescriptor {
    key: LocationKind;
    label: string;
    sortRank: number;
    allowRoot: boolean;
}

export interface GroupTypeDescriptor {
    key: (typeof GROUP_TYPES)[number];
    label: string;
    /** Env default for this type. Per-group override: `metadata.policy.severityFloor`. */
    severityFloorDefault: AlertSeverity | null;
    /** Env default for this type. Per-group override: `metadata.policy.retentionDays`. */
    retentionDaysDefault: number | null;
    /** Env default for this type. Per-group override: `metadata.policy.auditRetentionDays`. */
    auditRetentionDaysDefault: number | null;
}

export interface MembershipModeDescriptor {
    key: 'manual';
    label: string;
    enabled: boolean;
}

export interface OrganizationScopeModel {
    version: 1;
    locationKinds: LocationKindDescriptor[];
    groupTypes: GroupTypeDescriptor[];
    membershipModes: MembershipModeDescriptor[];
    groupMemberTypes: Array<(typeof GROUP_MEMBER_SUBJECT_TYPES)[number]>;
    tagAssignmentTypes: Array<(typeof TAG_SUBJECT_TYPES)[number]>;
    locationAssignmentTypes: Array<(typeof LOCATION_SUBJECT_TYPES)[number]>;
    capabilities: {
        customLocationKinds: false;
        dynamicGroups: false;
        nestedGroups: false;
        entityLocationOverride: false;
    };
    legacyTransition: {
        canonicalPhysicalScope: 'location';
        canonicalDashboardLocationParam: 'locationId';
        deprecatedDashboardLocationParams: ['siteId'];
        rootGroupImportMode: 'site-only';
    };
}

const COUNTRY_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    pattern: '^[A-Z]{2}$',
    examples: ['BG']
};

// ISO 4217 currency code (three upper-case letters) or null.
const CURRENCY_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    pattern: '^[A-Z]{3}$'
};
const UNIT_SYSTEM_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    enum: ['metric', 'imperial', null]
};
// Sidebar mark: 1-3 letters/digits, or null for the product default.
const BRAND_INITIALS_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    pattern: '^[A-Za-z0-9]{1,3}$'
};
// Palette token key (e.g. 'teal') or #RRGGBB hex — same rule as tag color.
const BRAND_COLOR_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    pattern: '^(#[0-9a-fA-F]{6}|[a-z][a-z0-9_-]{0,63})$'
};

// Exported so system.Bootstrap reuses the exact same org-profile shape instead
// of keeping a second copy that drifts.
export const PROFILE_SCHEMA: JsonSchema = {
    type: 'object',
    required: [
        'id',
        'name',
        'displayName',
        'countryCode',
        'timezoneDefault',
        'localeDefault',
        'currencyDefault',
        'unitSystemDefault',
        'brandInitials',
        'brandColor',
        'metadata'
    ],
    properties: {
        id: {type: 'string'},
        name: {type: ['string', 'null']},
        displayName: {type: ['string', 'null']},
        countryCode: COUNTRY_SCHEMA,
        timezoneDefault: {type: 'string', minLength: 1},
        localeDefault: {type: 'string', minLength: 1},
        currencyDefault: CURRENCY_SCHEMA,
        unitSystemDefault: UNIT_SYSTEM_SCHEMA,
        brandInitials: BRAND_INITIALS_SCHEMA,
        brandColor: BRAND_COLOR_SCHEMA,
        metadata: METADATA_SCHEMA
    }
};

const DISPLAY_NAME_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    maxLength: 300
};
const TIMEZONE_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    maxLength: 120
};
const LOCALE_SCHEMA: JsonSchema = {
    type: ['string', 'null'],
    maxLength: 32
};

const DEFAULTS_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['timezoneDefault', 'localeDefault'],
    properties: {
        timezoneDefault: {type: 'string', minLength: 1},
        localeDefault: {type: 'string', minLength: 1}
    }
};

const LOCATION_KIND_DESCRIPTOR_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['key', 'label', 'sortRank', 'allowRoot'],
    properties: {
        key: {type: 'string', enum: [...LOCATION_KINDS]},
        label: {type: 'string'},
        sortRank: {type: 'integer'},
        allowRoot: {type: 'boolean'}
    }
};

const GROUP_TYPE_DESCRIPTOR_SCHEMA: JsonSchema = {
    type: 'object',
    required: [
        'key',
        'label',
        'severityFloorDefault',
        'retentionDaysDefault',
        'auditRetentionDaysDefault'
    ],
    properties: {
        key: {type: 'string', enum: [...GROUP_TYPES]},
        label: {type: 'string'},
        severityFloorDefault: {
            type: ['string', 'null'],
            enum: [...ALERT_SEVERITIES, null]
        },
        retentionDaysDefault: {type: ['integer', 'null'], minimum: 1},
        auditRetentionDaysDefault: {type: ['integer', 'null'], minimum: 1}
    }
};

const MEMBERSHIP_MODE_DESCRIPTOR_SCHEMA: JsonSchema = {
    type: 'object',
    required: ['key', 'label', 'enabled'],
    properties: {
        key: {type: 'string', enum: ['manual']},
        label: {type: 'string'},
        enabled: {type: 'boolean'}
    }
};

const SCOPE_MODEL_SCHEMA: JsonSchema = {
    type: 'object',
    required: [
        'version',
        'locationKinds',
        'groupTypes',
        'membershipModes',
        'groupMemberTypes',
        'tagAssignmentTypes',
        'locationAssignmentTypes',
        'capabilities',
        'legacyTransition'
    ],
    properties: {
        version: {type: 'integer', enum: [1]},
        locationKinds: {type: 'array', items: LOCATION_KIND_DESCRIPTOR_SCHEMA},
        groupTypes: {type: 'array', items: GROUP_TYPE_DESCRIPTOR_SCHEMA},
        membershipModes: {
            type: 'array',
            items: MEMBERSHIP_MODE_DESCRIPTOR_SCHEMA
        },
        groupMemberTypes: {
            type: 'array',
            items: {type: 'string', enum: [...GROUP_MEMBER_SUBJECT_TYPES]}
        },
        tagAssignmentTypes: {
            type: 'array',
            items: {type: 'string', enum: [...TAG_SUBJECT_TYPES]}
        },
        locationAssignmentTypes: {
            type: 'array',
            items: {type: 'string', enum: [...LOCATION_SUBJECT_TYPES]}
        },
        capabilities: {
            type: 'object',
            required: [
                'customLocationKinds',
                'dynamicGroups',
                'nestedGroups',
                'entityLocationOverride'
            ],
            properties: {
                customLocationKinds: {type: 'boolean'},
                dynamicGroups: {type: 'boolean'},
                nestedGroups: {type: 'boolean'},
                entityLocationOverride: {type: 'boolean'}
            }
        },
        legacyTransition: {
            type: 'object',
            required: [
                'canonicalPhysicalScope',
                'canonicalDashboardLocationParam',
                'deprecatedDashboardLocationParams',
                'rootGroupImportMode'
            ],
            properties: {
                canonicalPhysicalScope: {type: 'string'},
                canonicalDashboardLocationParam: {type: 'string'},
                deprecatedDashboardLocationParams: {
                    type: 'array',
                    items: {type: 'string'}
                },
                rootGroupImportMode: {type: 'string'}
            }
        }
    }
};

const EMPTY_PARAMS: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {}
};

export const ORGANIZATION_GET_PROFILE_PARAMS = EMPTY_PARAMS;
export const ORGANIZATION_GET_DEFAULTS_PARAMS = EMPTY_PARAMS;
export const ORGANIZATION_GET_SCOPE_MODEL_PARAMS = EMPTY_PARAMS;

export const ORGANIZATION_SET_PROFILE_PARAMS: JsonSchema = {
    type: 'object',
    required: ['patch'],
    additionalProperties: false,
    properties: {
        patch: {
            type: 'object',
            additionalProperties: false,
            properties: {
                displayName: DISPLAY_NAME_SCHEMA,
                countryCode: COUNTRY_SCHEMA,
                timezoneDefault: TIMEZONE_SCHEMA,
                localeDefault: LOCALE_SCHEMA,
                currencyDefault: CURRENCY_SCHEMA,
                unitSystemDefault: UNIT_SYSTEM_SCHEMA,
                brandInitials: BRAND_INITIALS_SCHEMA,
                brandColor: BRAND_COLOR_SCHEMA,
                metadata: METADATA_SCHEMA
            }
        }
    }
};

export const ORGANIZATION_DESCRIBE: DescribeOutput = new DescribeBuilder(
    'organization',
    {
        kind: 'fleet-manager',
        description:
            'Read and update the caller organization profile, defaults, and scope model.'
    }
)
    .registerMethod('GetProfile', {
        safety: {operation: 'read'},
        params: ORGANIZATION_GET_PROFILE_PARAMS,
        response: PROFILE_SCHEMA,
        permission: {note: 'authenticated — scoped to caller organization'},
        description: "Return the caller's organization profile."
    })
    .registerMethod('SetProfile', {
        params: ORGANIZATION_SET_PROFILE_PARAMS,
        response: PROFILE_SCHEMA,
        permission: {component: 'organizations', operation: 'update'},
        description:
            'Partial-update the caller organization profile. Null field = clear.'
    })
    .registerMethod('RequestExport', {
        params: ORGANIZATION_REQUEST_EXPORT_PARAMS,
        response: EXPORT_JOB_SCHEMA,
        permission: {
            component: 'organizations',
            operation: 'update',
            note: 'current human tenant settings manager'
        },
        description:
            'Prepare an organization ZIP in the background. Only the requester can download it; prepared copies expire after seven days.'
    })
    .registerMethod('GetExport', {
        safety: {operation: 'read'},
        params: ORGANIZATION_GET_EXPORT_PARAMS,
        response: {
            type: 'object',
            required: ['job'],
            additionalProperties: false,
            properties: {job: {anyOf: [EXPORT_JOB_SCHEMA, {type: 'null'}]}}
        },
        permission: {
            component: 'organizations',
            operation: 'update',
            note: 'current original requester only'
        },
        description:
            'Read the requested export or the latest export owned by the current caller.'
    })
    .registerMethod('GetDeletionEligibility', {
        safety: {operation: 'read'},
        params: ORGANIZATION_GET_PROFILE_PARAMS,
        response: {
            type: 'object',
            required: ['eligible', 'reason', 'ownerUserId'],
            additionalProperties: false,
            properties: {
                eligible: {type: 'boolean'},
                reason: {type: 'string'},
                ownerUserId: {type: ['string', 'null']}
            }
        },
        permission: {component: 'organizations', operation: 'update'},
        description:
            'Read designated owner eligibility and closure readiness without requesting deletion.'
    })
    .registerMethod('AssignDeletionOwner', {
        params: ORGANIZATION_DELETION_OWNER_PARAMS,
        response: {
            type: 'object',
            required: ['ownerUserId'],
            additionalProperties: false,
            properties: {ownerUserId: {type: 'string'}}
        },
        permission: {
            note: 'freshly verified platform administrator; initial explicit assignment only'
        },
        description:
            'Explicitly assign the initial organization owner to a current human member.'
    })
    .registerMethod('TransferDeletionOwner', {
        params: ORGANIZATION_DELETION_OWNER_PARAMS,
        response: {
            type: 'object',
            required: ['ownerUserId'],
            additionalProperties: false,
            properties: {ownerUserId: {type: 'string'}}
        },
        permission: {note: 'current designated human owner'},
        description:
            'Transfer organization ownership to another current human member.'
    })
    .registerMethod('RequestDeletion', {
        params: ORGANIZATION_REQUEST_DELETION_PARAMS,
        response: DELETION_REQUEST_SCHEMA,
        permission: {
            component: 'organizations',
            operation: 'update',
            note: 'designated human owner with current tenant-wide settings grant; activation gated; no PAT/service/system callers'
        },
        description:
            'Confirm irreversible automatic deletion using the exact current organization name. Requires a designated owner with current tenant-wide authority. Admission fails closed until all activation integrations are verified. SQL-stage acknowledgment is not full erasure.'
    })
    .registerMethod('ListDeletionRequests', {
        safety: {operation: 'read'},
        params: ORGANIZATION_LIST_DELETION_REQUESTS_PARAMS,
        response: DELETION_REQUEST_LIST_SCHEMA,
        permission: {
            component: 'organizations',
            operation: 'update',
            note: 'designated human owner with current tenant-wide settings grant; no PAT/service/system callers'
        },
        description:
            'List automatic operations and legacy manual requests in the caller organization, newest first. SQL-stage completion is not full erasure. Cursor is the last returned ID; default limit 20, maximum 100.'
    })
    .registerMethod('CancelDeletionRequest', {
        params: ORGANIZATION_CANCEL_DELETION_REQUEST_PARAMS,
        response: DELETION_REQUEST_SCHEMA,
        permission: {
            component: 'organizations',
            operation: 'update',
            note: 'designated human owner with current tenant-wide settings grant; legacy manual requests only'
        },
        description:
            'Cancel legacy manual pending intent only. Automatic irreversible deletion cannot be cancelled.'
    })
    .registerMethod('GetDefaults', {
        safety: {operation: 'read'},
        params: ORGANIZATION_GET_DEFAULTS_PARAMS,
        response: DEFAULTS_SCHEMA,
        permission: {note: 'authenticated — scoped to caller organization'},
        description:
            "Return the caller organization's default timezone + locale."
    })
    .registerMethod('GetScopeModel', {
        safety: {operation: 'read'},
        params: ORGANIZATION_GET_SCOPE_MODEL_PARAMS,
        response: SCOPE_MODEL_SCHEMA,
        permission: {note: 'authenticated'},
        description:
            'Single source of truth for frontend form construction — location kinds, group types, membership modes, subject-type enums, phase-1 capabilities, and legacy-transition flags.'
    })
    .build();

import type {
    FieldRule,
    NodeConfigurationIssue,
    NodeRule,
    ReferenceRule
} from '../types/automationNodeConfigurationValidation.types';

export const FLEET_OPERATION_TYPES = [
    'fm-rpc',
    'fm-tag',
    'fm-group',
    'fm-location',
    'fm-device',
    'fm-component-catalog',
    'fm-component-state',
    'fm-component-action',
    'fm-schedule',
    'fm-variable',
    'fm-webhook',
    'fm-script',
    'fm-firmware',
    'fm-backup',
    'fm-certificate',
    'fm-diagnostics',
    'fm-alert',
    'fm-report',
    'fm-energy',
    'fm-notification',
    'fm-audit'
] as const;

export const SERVER_REFERENCE: ReferenceRule = {
    property: 'server',
    types: ['fm-server'],
    required: true
};

// Which devices an event or trigger node listens to.
export const DEVICE_SCOPE_FIELDS: Readonly<Record<string, FieldRule>> = {
    scopeType: {
        kind: 'string',
        values: ['all', 'devices', 'group', 'location']
    },
    deviceIds: {kind: 'string'},
    groupId: {kind: 'string'},
    locationId: {kind: 'string'},
    refreshMinutes: {kind: 'integer', numericString: true, minimum: 1}
};

export const CONFIG_RULES: Readonly<Record<string, NodeRule>> = {
    'fm-server': {
        fields: {
            name: {kind: 'string'},
            baseUrl: {kind: 'string'},
            wsUrl: {kind: 'string'}
        }
    },
    'mqtt-broker': {
        fields: {
            broker: {kind: 'string', required: true},
            port: {
                kind: 'integer',
                numericString: true,
                minimum: 1,
                maximum: 65_535
            },
            keepalive: {
                kind: 'integer',
                numericString: true,
                minimum: 0,
                maximum: 65_535
            },
            cleansession: {kind: 'boolean'}
        }
    },
    'tls-config': {
        fields: {
            name: {kind: 'string'},
            cert: {kind: 'string'},
            key: {kind: 'string'},
            ca: {kind: 'string'},
            verifyservercert: {kind: 'boolean'}
        }
    }
};

export const PARTIALLY_VALIDATED_NODE_TYPES = Object.freeze([
    'mqtt-broker',
    'tls-config',
    'debug',
    'function',
    'http in',
    'http request',
    'http response',
    'mqtt in',
    'mqtt out',
    'switch',
    'catch',
    'change',
    'comment',
    'complete',
    'delay',
    'inject',
    'link call',
    'link in',
    'link out',
    'status',
    'template',
    'trigger'
]);

export function issue(
    code: string,
    path: string,
    message: string
): NodeConfigurationIssue {
    return {code, path, message};
}

export function nonNegativeInteger(value: unknown): number | undefined {
    return Number.isSafeInteger(value) && Number(value) >= 0
        ? Number(value)
        : undefined;
}

export function positiveInteger(value: unknown): number | undefined {
    return Number.isSafeInteger(value) && Number(value) > 0
        ? Number(value)
        : undefined;
}

// Hand rules and installed definitions can name the same fault once each.
export function withoutDuplicates(
    issues: NodeConfigurationIssue[]
): NodeConfigurationIssue[] {
    const seen = new Set<string>();
    return issues.filter((item) => {
        const key = `${item.code}\u0000${item.path}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

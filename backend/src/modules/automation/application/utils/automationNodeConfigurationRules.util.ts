import {
    CONFIG_RULES,
    DEVICE_SCOPE_FIELDS,
    FLEET_OPERATION_TYPES,
    nonNegativeInteger,
    PARTIALLY_VALIDATED_NODE_TYPES,
    positiveInteger,
    SERVER_REFERENCE
} from './automationNodeConfigurationValidation.util';
import {uncheckedDefinitionProperties} from './nodeRed/nodeDefinitions.utils';

import type {
    NodeConfigurationValidationCoverage,
    NodeRule
} from '../types/automationNodeConfigurationValidation.types';
import type {NodeRedNodeDefinitions} from '../types/automationNodeDefinitions.types';

export const NODE_RULES: Readonly<Record<string, NodeRule>> = {
    inject: {
        fields: {
            once: {kind: 'boolean'},
            onceDelay: {kind: 'number', numericString: true, minimum: 0},
            repeat: {kind: 'string'},
            crontab: {kind: 'string'}
        },
        outputs: 1
    },
    debug: {
        fields: {
            active: {kind: 'boolean'},
            tosidebar: {kind: 'boolean'},
            console: {kind: 'boolean'},
            complete: {kind: 'string'}
        },
        outputs: 0
    },
    change: {outputs: 1},
    switch: {
        fields: {outputs: {kind: 'integer', required: true, minimum: 1}},
        outputs: (record) => positiveInteger(record.outputs)
    },
    function: {
        fields: {
            func: {kind: 'string'},
            outputs: {kind: 'integer', minimum: 0},
            timeout: {kind: 'number', numericString: true, minimum: 0}
        },
        outputs: (record) => nonNegativeInteger(record.outputs)
    },
    delay: {
        fields: {
            timeout: {kind: 'string'},
            timeoutUnits: {
                kind: 'string',
                values: ['milliseconds', 'seconds', 'minutes', 'hours', 'days']
            },
            rate: {kind: 'string'},
            nbRateUnits: {kind: 'number', numericString: true, minimum: 1}
        },
        outputs: 1
    },
    trigger: {outputs: 1},
    template: {
        fields: {template: {kind: 'string'}, syntax: {kind: 'string'}},
        outputs: 1
    },
    'http in': {
        fields: {
            url: {kind: 'string', required: true},
            method: {
                kind: 'string',
                required: true,
                values: ['get', 'post', 'put', 'delete', 'patch', 'options']
            }
        },
        outputs: 1
    },
    'http response': {
        fields: {statusCode: {kind: 'string'}, headers: {kind: 'object'}},
        outputs: 0
    },
    'http request': {
        fields: {
            method: {kind: 'string', required: true},
            url: {kind: 'string'},
            ret: {kind: 'string', values: ['txt', 'bin', 'obj']}
        },
        references: [{property: 'tls', types: ['tls-config']}],
        outputs: 1
    },
    'mqtt in': {
        fields: {
            topic: {kind: 'string', required: true},
            qos: {kind: 'string'}
        },
        references: [
            {property: 'broker', types: ['mqtt-broker'], required: true}
        ],
        outputs: 1
    },
    'mqtt out': {
        fields: {topic: {kind: 'string'}, qos: {kind: 'string'}},
        references: [
            {property: 'broker', types: ['mqtt-broker'], required: true}
        ],
        outputs: 0
    },
    'link in': {outputs: 1},
    'link out': {outputs: 0},
    'link call': {outputs: 1},
    catch: {outputs: 1},
    status: {outputs: 1},
    complete: {outputs: 1},
    comment: {outputs: 0},
    'fm-target': {
        fields: {
            deviceIds: {kind: 'string'},
            groupIds: {kind: 'string'},
            locationIds: {kind: 'string'},
            tagKeys: {kind: 'string'},
            fleet: {kind: 'boolean'}
        },
        outputs: 1
    },
    'fm-device-event': {
        fields: {
            events: {kind: 'string'},
            filterJson: {kind: 'string'},
            ...DEVICE_SCOPE_FIELDS
        },
        references: [SERVER_REFERENCE],
        outputs: 1
    },
    'fm-trigger-threshold': {
        fields: {
            path: {kind: 'string', required: true},
            operator: {kind: 'string', values: ['above', 'below']},
            limit: {kind: 'number', numericString: true, required: true},
            forSeconds: {kind: 'integer', numericString: true, minimum: 0},
            fireOnStart: {kind: 'boolean'},
            ...DEVICE_SCOPE_FIELDS
        },
        references: [SERVER_REFERENCE],
        outputs: 2
    },
    'fm-trigger-status': {
        fields: {
            watch: {kind: 'string', values: ['both', 'offline', 'online']},
            forSeconds: {kind: 'integer', numericString: true, minimum: 0},
            outputCurrent: {kind: 'boolean'},
            ...DEVICE_SCOPE_FIELDS
        },
        references: [SERVER_REFERENCE],
        outputs: 1
    },
    'fm-trigger-button': {
        fields: {
            component: {kind: 'string'},
            eventTypes: {kind: 'string'},
            ...DEVICE_SCOPE_FIELDS
        },
        references: [SERVER_REFERENCE],
        outputs: 1
    },
    'fm-webhook-in': {
        fields: {
            hookId: {kind: 'string', required: true},
            respond: {kind: 'string', values: ['auto', 'flow']},
            allowQueryToken: {kind: 'boolean'}
        },
        references: [{property: 'server', types: ['fm-server']}],
        outputs: 1
    }
};

for (const type of FLEET_OPERATION_TYPES) {
    (NODE_RULES as Record<string, NodeRule>)[type] = {
        fields: {
            operation: {kind: 'string'},
            paramsSource: {
                kind: 'string',
                values: ['auto', 'msg.params', 'msg.payload', 'config', 'merge']
            },
            paramsJson: {kind: 'string'}
        },
        references: [
            {property: 'server', types: ['fm-server'], required: true}
        ],
        outputs: 1
    };
}

const VALIDATED_NODE_TYPES = Object.freeze(
    [...Object.keys(CONFIG_RULES), ...Object.keys(NODE_RULES)]
        .filter(
            (type) =>
                !(PARTIALLY_VALIDATED_NODE_TYPES as readonly string[]).includes(
                    type
                )
        )
        .sort()
);

function handRuleCoverage(
    installedNodeTypes: ReadonlySet<string>
): NodeConfigurationValidationCoverage {
    const supported = new Set([
        ...VALIDATED_NODE_TYPES,
        ...PARTIALLY_VALIDATED_NODE_TYPES
    ]);
    return {
        version: 1,
        definitionSource: 'unavailable',
        validatedNodeTypes: [...VALIDATED_NODE_TYPES],
        partiallyValidatedNodeTypes: [...PARTIALLY_VALIDATED_NODE_TYPES],
        unvalidatedInstalledNodeTypes: [...installedNodeTypes]
            .filter(
                (type) => !supported.has(type) && !type.startsWith('subflow:')
            )
            .sort(),
        uncheckedProperties: [],
        evaluatesEditorJavaScript: false
    };
}

function definitionCoverage(
    installedNodeTypes: ReadonlySet<string>,
    definitions: NodeRedNodeDefinitions
): NodeConfigurationValidationCoverage {
    const types = [
        ...new Set([...installedNodeTypes, ...Object.keys(definitions.types)])
    ]
        .filter((type) => !type.startsWith('subflow:'))
        .sort();
    const uncheckedProperties = types.flatMap((type) => {
        const definition = Object.hasOwn(definitions.types, type)
            ? definitions.types[type]
            : undefined;
        const properties = definition
            ? uncheckedDefinitionProperties(definition)
            : [];
        return properties.length > 0 ? [{type, properties}] : [];
    });
    const partial = new Set(uncheckedProperties.map((entry) => entry.type));
    const described = (type: string) =>
        Object.hasOwn(definitions.types, type) ||
        Object.hasOwn(NODE_RULES, type) ||
        Object.hasOwn(CONFIG_RULES, type);
    return {
        version: 1,
        definitionSource: 'installed-node-red',
        validatedNodeTypes: types.filter(
            (type) => described(type) && !partial.has(type)
        ),
        partiallyValidatedNodeTypes: [...partial],
        unvalidatedInstalledNodeTypes: types.filter((type) => !described(type)),
        uncheckedProperties,
        evaluatesEditorJavaScript: false
    };
}

export function nodeConfigurationValidationCoverage(
    installedNodeTypes: ReadonlySet<string> = new Set(),
    definitions: NodeRedNodeDefinitions | null = null
): NodeConfigurationValidationCoverage {
    return definitions
        ? definitionCoverage(installedNodeTypes, definitions)
        : handRuleCoverage(installedNodeTypes);
}

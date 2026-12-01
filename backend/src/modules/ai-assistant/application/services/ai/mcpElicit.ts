// elicitation/create per spec: flat primitive schema, one prompt, never for sensitive data

import {tuning} from '@platform/config/tuning';

import {
    FOREVER_DAYS,
    lengthText,
    TITLED_ENUM_SINCE
} from '../../utils/aiAssistantMcpElicit.util';

import type {
    ElicitationOptions,
    ElicitationParams,
    ElicitationRequest,
    LongestRemember
} from '../../types/aiAssistantMcpElicitAi.types';

function rememberChoicesList(longest: LongestRemember) {
    return [
        {const: 'always', title: 'Ask every time'},
        {
            const: 'session',
            title: `Stop asking for ${lengthText(tuning.mcp.standingApprovalTtlMin)}`
        },
        ...(longest === 'forever'
            ? [
                  {
                      const: 'never',
                      title: `Stop asking for ${FOREVER_DAYS} days`
                  }
              ]
            : [])
    ];
}

// The choice list in the form the client's negotiated revision defines.
function rememberChoices(
    protocolVersion: string | undefined,
    longest: LongestRemember
) {
    const choices = rememberChoicesList(longest);
    if (protocolVersion && protocolVersion >= TITLED_ENUM_SINCE) {
        return {oneOf: choices.map((choice) => ({...choice}))};
    }
    return {
        enum: choices.map((choice) => choice.const),
        enumNames: choices.map((choice) => choice.title)
    };
}

export function buildElicitationRequest(
    requestId: string,
    summary: string,
    options: ElicitationOptions = {}
): ElicitationRequest {
    return {
        jsonrpc: '2.0',
        id: requestId,
        method: 'elicitation/create',
        params: buildElicitationParams(summary, options)
    };
}

/** The approval form, the same whichever way the question travels. */
export function buildElicitationParams(
    summary: string,
    options: ElicitationOptions = {}
): ElicitationParams {
    const {
        allowRemember = true,
        longestRemember = 'forever',
        protocolVersion
    } = options;
    const remember = {
        remember: {
            type: 'string',
            title: 'Ask me again?',
            description:
                'Whether to keep asking for this exact action on this exact target.',
            ...rememberChoices(protocolVersion, longestRemember),
            default: 'always'
        }
    };
    return {
        message: summary,
        requestedSchema: {
            type: 'object',
            properties: {
                approve: {
                    type: 'boolean',
                    title: 'Run this action',
                    description: summary,
                    default: false
                },
                ...(allowRemember ? remember : {})
            },
            required: ['approve']
        }
    };
}

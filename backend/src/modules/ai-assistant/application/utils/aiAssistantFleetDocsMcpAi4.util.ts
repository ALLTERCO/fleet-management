import {McpError} from '../types/aiAssistantMcp.error';
import {quotedArguments} from './aiAssistantFleetDocsMcp.util';
import {readPromptArguments} from './aiAssistantFleetDocsMcpAi2.util';

import type {McpMessage} from '../types/aiAssistantFleetDocsMcp.types';
import type {McpPrompt} from '../types/aiAssistantFleetDocsMcpAi.types';

export const PROMPTS: McpPrompt[] = [
    {
        name: 'diagnose_offline_device',
        title: 'Why is this device offline?',
        description:
            'Work out why one device stopped reporting, and say what to do about it.',
        arguments: [
            {
                name: 'device',
                description: 'Device id or name.',
                required: true
            }
        ],
        build: (a) =>
            [
                `Device ${a.device} is not reporting. Find out why.`,
                '',
                'Use fm_read for device.Get to see its last-seen time, firmware',
                'and connection kind, then check whether other devices at the',
                'same location are also quiet — one site off looks like many',
                'devices down. Check for open alerts on it.',
                '',
                'Answer with: what is wrong, how sure you are, and the single',
                'next action. If it needs someone on site, say so plainly.'
            ].join('\n')
    },
    {
        name: 'explain_energy_use',
        title: 'Where is my energy going?',
        description:
            'Break down consumption for a site or device over a period, and name the biggest movers.',
        arguments: [
            {
                name: 'scope',
                description: 'Device, group or location.',
                required: true
            },
            {
                name: 'period',
                description: 'e.g. "last 7 days".',
                required: false
            }
        ],
        build: (a) =>
            [
                `Explain the energy use for ${a.scope} over ${a.period || 'the last 7 days'}.`,
                '',
                'Use get_api_method("energy.Query") for the exact tag names',
                'before you call it, then fm_read to run it. Group by meter or',
                'role so the answer is about equipment, not raw channels.',
                '',
                'Report the total, the three biggest consumers, and anything',
                'that changed against the period before. Give kWh and cost if a',
                'tariff is set. Say which numbers are measured and which are',
                'estimated.'
            ].join('\n')
    },
    {
        name: 'set_up_alert',
        title: 'Set up an alert',
        description:
            'Create an alert rule from a plain-language description, previewing it before anything is saved.',
        arguments: [
            {
                name: 'goal',
                description: 'What should be watched, in plain words.',
                required: true
            }
        ],
        build: (a) =>
            [
                `Set up an alert for: ${a.goal}`,
                '',
                'Use search_methods to find the alert methods and',
                'get_api_method for the rule shape. Pick the rule kind that',
                'matches the intent rather than the first one that fits.',
                '',
                'Before creating anything, tell me in one sentence what will',
                'fire, how often it could fire, and who gets told. Creating a',
                'rule is a write, so it goes through fm_write; show me the',
                'preview and wait.'
            ].join('\n')
    },
    {
        name: 'change_safely',
        title: 'Make a change safely',
        description:
            'Carry out a change using the prepare, review and confirm flow, so a human sees it before it happens.',
        arguments: [
            {
                name: 'goal',
                description: 'The change you want made.',
                required: true
            }
        ],
        build: (a) =>
            [
                `Make this change: ${a.goal}`,
                '',
                'Read fm_capabilities first so you know what this key may do.',
                'Find the method with search_methods, check its shape with',
                'get_api_method, then call fm_write with mode "prepare".',
                '',
                'Show me the preview in your own words: what changes, on what,',
                'and whether it can be undone. Wait for my yes before calling',
                'fm_confirm_write. If a write is refused, tell me the reason',
                'rather than trying another route to the same thing.'
            ].join('\n')
    },
    {
        name: 'review_agent_activity',
        title: 'What has an agent key been doing?',
        description:
            'Review everything one agent credential changed, for an incident or a routine check.',
        arguments: [
            {name: 'key', description: 'The agent key id.', required: true},
            {
                name: 'period',
                description: 'e.g. "last 24 hours".',
                required: false
            }
        ],
        build: (a) =>
            [
                `Review what agent key ${a.key} did over ${a.period || 'the last 24 hours'}.`,
                '',
                'Use fm_read for audit.Query with agentKeyId set to that key.',
                'Rows sharing a correlationId came from one tool call, so group',
                'them that way rather than listing them flat.',
                '',
                'Separate reads from writes. Call out anything destructive,',
                'anything that failed, and anything that looks unlike the rest.',
                'If nothing stands out, say so in one line.'
            ].join('\n')
    }
];

export function getPrompt(params: McpMessage['params']) {
    const name = String(params?.name ?? '');
    const prompt = PROMPTS.find((entry) => entry.name === name);
    if (!prompt) {
        throw new McpError('invalid_params', `Unknown prompt: ${name}`);
    }
    const values = readPromptArguments(prompt, params?.arguments);
    return {
        description: prompt.description,
        messages: [
            {
                role: 'user',
                content: {
                    type: 'text',
                    text: prompt.build(quotedArguments(values))
                }
            }
        ]
    };
}

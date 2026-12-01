// A human must see what the flow can do before it runs

import {
    mergeTargetScopes,
    nodeTargetScope
} from '../../../../automation/application/utils/nodeRed/flowDeviceIds.utils';
import {quoteForPrompt} from '../../utils/ai/promptText.js';
import {
    addressLine,
    codeLines,
    graphLabel,
    graphNodes,
    listed,
    MAX_LISTED,
    recipeDetails,
    record,
    scopedDetails,
    shown,
    startLine,
    str,
    targetLine
} from '../../utils/aiAssistantAutomationWriteSummary.util';
import {riskWarning} from '../../utils/aiAssistantAutomationWriteSummaryAi.util';

import type {WriteSummary} from '../../types/aiAssistantAutomationWriteSummary.types';
import type {Params} from '../../types/aiAssistantAutomationWriteSummaryAi.types';

export const AUTOMATION_SUMMARY_BUILDERS: Record<
    string,
    (p: Params) => WriteSummary
> = {
    'automation.graph.create': (p) =>
        graphSummary(`Create automation ${graphLabel(p)}.`, p),
    'automation.graph.update': (p) =>
        graphSummary(
            `Replace automation ${shown(p.flowId)} with ${graphLabel(p)}.`,
            p
        ),
    'automation.create': (p) => ({
        title: `Create automation ${quoteForPrompt(p.name)}.`,
        reversible: true,
        details: [
            ...recipeDetails(p),
            'It starts running as soon as it is saved.'
        ]
    }),
    'automation.update': (p) => ({
        title: `Change automation ${shown(p.flowId)}.`,
        reversible: true,
        affected: `automation ${shown(p.flowId)}`,
        details: recipeDetails(p)
    }),
    'automation.setenabled': (p) => ({
        title:
            p.enabled === true
                ? `Switch on automation ${shown(p.flowId)}. It starts running now.`
                : `Switch off automation ${shown(p.flowId)}. It stops running.`,
        reversible: true,
        affected: `automation ${shown(p.flowId)}`
    }),
    'scopedautomation.create': (p) => ({
        title: `Create scoped automation ${quoteForPrompt(p.name)}.`,
        reversible: true,
        details: [
            ...scopedDetails(p),
            'It starts running as soon as it is saved.'
        ]
    }),
    'scopedautomation.update': (p) => ({
        title: `Change scoped automation ${shown(p.id)}.`,
        reversible: true,
        affected: `scoped automation ${shown(p.id)}`,
        details: scopedDetails(p)
    }),
    'scopedautomation.run': (p) => ({
        title: `Run scoped automation ${shown(p.id)} now.`,
        reversible: false,
        affected: `scoped automation ${shown(p.id)}`
    })
};

function graphSummary(title: string, p: Params): WriteSummary {
    const graph = record(p.graph);
    const nodes = graphNodes(graph);
    const types = [...new Set(nodes.map((node) => str(node.type)))].sort();
    const code = codeLines(nodes);
    const addresses = addressLine(nodes);
    const details = [
        `${nodes.length} nodes. Types: ${listed(types) || 'none'}.`,
        ...riskWarning(types),
        ...code.lines,
        ...addresses.lines,
        startLine(record(graph.properties)),
        targetLine(mergeTargetScopes(nodes.map(nodeTargetScope)))
    ];
    return {
        title,
        reversible: true,
        details,
        ...(types.length > MAX_LISTED || code.cut || addresses.cut
            ? {incomplete: true}
            : {})
    };
}

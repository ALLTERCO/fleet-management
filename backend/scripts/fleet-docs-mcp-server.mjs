// Thin stdio transport for the read-only docs MCP. The logic lives once
// in backend/src/modules/ai/fleetDocsMcp.ts (shared with the /mcp HTTP
// route); tsx is registered here so plain `node` can load that source.
import * as readline from 'node:readline';

import {Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {register as registerCjsLoader} from 'tsx/cjs/api';
import {register as registerEsmLoader} from 'tsx/esm/api';

// The imported module is CJS (backend has no "type":"module"), so its sibling
// `import './x.js'` runs as require() — which needs tsx's CJS hook too, or Node
// 24 throws MODULE_NOT_FOUND. ESM-only registration is not enough.
registerEsmLoader();
registerCjsLoader();
const core = await import(
    '../src/modules/ai-assistant/application/services/ai/fleetDocsMcp.ts'
);
const {AgentOperate} = await import(
    '../src/modules/ai-assistant/application/services/ai/agentOperate.ts'
);
const {Situation} = await import(
    '../src/modules/ai-assistant/application/services/ai/situation.ts'
);
const {McpApprovals} = await import(
    '../src/modules/ai-assistant/application/services/ai/mcpApprovals.ts'
);
const {McpRoutineMode} = await import(
    '../src/modules/ai-assistant/application/services/ai/mcpRoutineMode.ts'
);
const {McpGovernance} = await import(
    '../src/modules/ai-assistant/application/services/ai/mcpGovernance.ts'
);
const {McpPolicy} = await import(
    '../src/modules/ai-assistant/application/services/ai/mcpPolicy.ts'
);
const {LiveTools} = await import(
    '../src/modules/ai-assistant/application/services/ai/liveTools.ts'
);
const {MethodDiscovery} = await import(
    '../src/modules/ai-assistant/application/services/ai/methodDiscovery.ts'
);
const {WorkflowDiscovery} = await import(
    '../src/modules/ai-assistant/application/services/ai/workflowDiscovery.ts'
);
const {OperationCoverage} = await import(
    '../src/modules/ai-assistant/application/services/ai/operationCoverage.ts'
);
const {OperationCoverageData} = await import(
    '../src/modules/ai-assistant/application/utils/ai/operationCoverageData.ts'
);
const {McpError} = await import(
    '../src/modules/ai-assistant/application/types/aiAssistantMcp.error.ts'
);
const {errorResponse} = await import(
    '../src/modules/ai-assistant/application/utils/aiAssistantFleetDocsMcpAi3.util.ts'
);

// Only the docs core and the classes it takes: this server has no Redis,
// database or HTTP runtime, so the app's modules are not loaded.
class FleetDocsMcpServerModule {}
Module({
    providers: [
        core.FleetDocsMcp,
        AgentOperate,
        Situation,
        McpApprovals,
        McpRoutineMode,
        McpGovernance,
        McpPolicy,
        LiveTools,
        MethodDiscovery,
        WorkflowDiscovery,
        OperationCoverage,
        OperationCoverageData
    ]
})(FleetDocsMcpServerModule);

function writeMessage(message) {
    process.stdout.write(`${JSON.stringify(message)}\n`);
}

export async function runServer() {
    // stdout carries the protocol, so Nest logs nothing.
    const context = await NestFactory.createApplicationContext(
        FleetDocsMcpServerModule,
        {logger: false}
    );
    const docsMcp = context.get(core.FleetDocsMcp);
    const input = readline.createInterface({
        input: process.stdin,
        crlfDelay: Number.POSITIVE_INFINITY
    });
    for await (const line of input) {
        if (!line.trim()) continue;
        let message;
        try {
            message = JSON.parse(line);
        } catch {
            writeMessage(
                errorResponse(null, new McpError('parse_error', 'Invalid JSON'))
            );
            continue;
        }
        try {
            const result = await docsMcp.handleRequest(message);
            if (result) writeMessage(result);
        } catch (error) {
            writeMessage(errorResponse(message?.id ?? null, error));
        }
    }
    await context.close();
}

if (import.meta.url === `file://${process.argv[1]}`) {
    await runServer();
}

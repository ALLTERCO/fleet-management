import {
    nodeId,
    SCOPED_FLOW_MARKER,
    scopedAutomationFlowId
} from '../../utils/automationScopedAutomationCompiler.util';

import type {ScopedAutomationRecord} from '@contracts/scopedautomation';
import type {CompiledScopedAutomation} from '../../types/automationScopedAutomationCompiler.types';

export function compileScopedAutomation(
    automation: Pick<ScopedAutomationRecord, 'id' | 'name' | 'schedule'>,
    executionToken: string
): CompiledScopedAutomation {
    const flowId = scopedAutomationFlowId(automation.id);
    const triggerId = nodeId(automation.id, 'trigger');
    const paramsId = nodeId(automation.id, 'params');
    const actionId = nodeId(automation.id, 'run');
    const serverId = nodeId(automation.id, 'server');
    const schedule = automation.schedule;
    return {
        flowId,
        records: [
            {
                id: flowId,
                type: 'tab',
                label: automation.name,
                disabled: false,
                info: SCOPED_FLOW_MARKER
            },
            {
                id: triggerId,
                type: 'inject',
                z: flowId,
                name:
                    schedule.kind === 'cron'
                        ? `At ${schedule.expression}`
                        : `Every ${schedule.seconds}s`,
                props: [],
                repeat:
                    schedule.kind === 'timer' ? String(schedule.seconds) : '',
                crontab: schedule.kind === 'cron' ? schedule.expression : '',
                once: false,
                x: 180,
                y: 180,
                wires: [[paramsId]]
            },
            {
                id: paramsId,
                type: 'change',
                z: flowId,
                name: 'Prepare scoped invocation',
                rules: [
                    {
                        t: 'set',
                        p: 'params',
                        pt: 'msg',
                        to: JSON.stringify({
                            id: automation.id,
                            executionToken
                        }),
                        tot: 'json'
                    },
                    {
                        t: 'set',
                        p: 'params.invocationId',
                        pt: 'msg',
                        to: '_msgid',
                        tot: 'msg'
                    }
                ],
                action: '',
                property: '',
                from: '',
                to: '',
                reg: false,
                x: 450,
                y: 180,
                wires: [[actionId]]
            },
            {
                id: actionId,
                type: 'fm-rpc',
                z: flowId,
                name: 'Run scoped automation',
                server: serverId,
                operation: 'ScopedAutomation.Run',
                paramsSource: 'auto',
                paramsJson: JSON.stringify({
                    id: automation.id,
                    executionToken
                }),
                x: 720,
                y: 180,
                wires: [[]]
            },
            {
                id: serverId,
                type: 'fm-server',
                z: flowId,
                name: `Scoped ${automation.name}`,
                baseUrl: '',
                wsUrl: ''
            }
        ]
    };
}

import {createHash} from 'node:crypto';

import type {ScopedAutomationDefinition} from '@contracts/scopedautomation';
import type {FlowRecord} from '../types/automationNodeDefinitions.types';
import type {CompiledScopedAutomation} from '../types/automationScopedAutomationCompiler.types';

export const SCOPED_FLOW_MARKER = 'Fleet Manager device-scoped automation';

export function nodeId(automationId: string, role: string): string {
    const digest = createHash('sha256').update(automationId).digest('hex');
    return `${digest.slice(0, 12)}${createHash('sha256').update(role).digest('hex').slice(0, 4)}`;
}

export function scopedAutomationFlowId(automationId: string): string {
    return nodeId(automationId, 'flow');
}

export function replaceCompiledFlow(
    current: readonly FlowRecord[],
    flowId: string | null,
    compiled: CompiledScopedAutomation
): FlowRecord[] {
    assertOwnedFlow(current, flowId, automationIdIn(compiled.records));
    const withoutOld = flowId
        ? current.filter(
              (record) => record.id !== flowId && record.z !== flowId
          )
        : [...current];
    const ids = new Set(withoutOld.map((record) => String(record.id)));
    if (compiled.records.some((record) => ids.has(String(record.id)))) {
        throw new Error('scoped automation Node-RED id collision');
    }
    return [...withoutOld, ...compiled.records];
}

export function removeCompiledFlow(
    current: readonly FlowRecord[],
    flowId: string,
    automationId: string
): FlowRecord[] {
    assertOwnedFlow(current, flowId, automationId);
    return current.filter(
        (record) => record.id !== flowId && record.z !== flowId
    );
}

function assertOwnedFlow(
    records: readonly FlowRecord[],
    flowId: string | null,
    automationId: string | null
): void {
    if (!flowId) return;
    const tab = records.find((record) => record.id === flowId);
    if (!tab) return;
    const ownedCall = records.some((record) => {
        if (
            record.z !== flowId ||
            record.operation !== 'ScopedAutomation.Run'
        ) {
            return false;
        }
        try {
            const params = JSON.parse(String(record.paramsJson)) as {
                id?: unknown;
            };
            return params.id === automationId;
        } catch {
            return false;
        }
    });
    if (tab.info !== SCOPED_FLOW_MARKER || !ownedCall) {
        throw new Error('refusing to replace a non-scoped Node-RED flow');
    }
}

function automationIdIn(records: readonly FlowRecord[]): string | null {
    const call = records.find(
        (record) => record.operation === 'ScopedAutomation.Run'
    );
    if (!call) return null;
    try {
        const params = JSON.parse(String(call.paramsJson)) as {id?: unknown};
        return typeof params.id === 'string' ? params.id : null;
    } catch {
        return null;
    }
}

export function normalizeScopedDefinition(
    input: ScopedAutomationDefinition
): ScopedAutomationDefinition {
    return {
        name: input.name.trim(),
        deviceIds: [...new Set(input.deviceIds.map((id) => id.trim()))].sort(),
        schedule:
            input.schedule.kind === 'cron'
                ? {
                      kind: 'cron',
                      expression: input.schedule.expression.trim()
                  }
                : {...input.schedule},
        method: input.method.trim(),
        params: input.params ?? {}
    };
}

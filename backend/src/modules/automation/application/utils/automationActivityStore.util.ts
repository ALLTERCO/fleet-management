import type {
    FlowActivity,
    TimedReport
} from '../types/automationActivityStore.types';

export const ACTIVITY_LIMITS = {
    /** Errors kept per flow, newest first. */
    errorsPerFlow: 20,
    /** Flows tracked at once; the least recently active one is dropped. */
    flows: 500
} as const;

export function recordRun(flow: FlowActivity, input: TimedReport): void {
    flow.lastRunAt = input.at;
    flow.runCount += 1;
}

export function emptyActivity(flowId: string): FlowActivity {
    return {flowId, runCount: 0, errorCount: 0, errors: []};
}

export function copyOf(flow: FlowActivity): FlowActivity {
    return {...flow, errors: flow.errors.map((error) => ({...error}))};
}

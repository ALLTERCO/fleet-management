// In memory on purpose (a "lately" view, not an audit trail); caps stop a chatty flow growing memory.

import {Injectable} from '@nestjs/common';

import {
    ACTIVITY_LIMITS,
    copyOf,
    emptyActivity,
    recordRun
} from '../../utils/automationActivityStore.util';

import type {
    ActivityKind,
    ActivityReport,
    FlowActivity,
    Recorder,
    TimedReport
} from '../../types/automationActivityStore.types';

/** What the RPC component needs: record a node's report, read it back. */
interface FlowActivityLog {
    record(report: ActivityReport, now?: Date): void;
    read(flowId?: string): FlowActivity[];
}

@Injectable()
export class ActivityStore implements FlowActivityLog {
    private static readonly RECORDERS: Record<ActivityKind, Recorder> = {
        run: recordRun,
        error: ActivityStore.recordError
    };

    // Map keeps insertion order; re-inserting per report makes the first key the least recently active.
    readonly #flows = new Map<string, FlowActivity>();

    record(report: ActivityReport, now: Date = new Date()): void {
        const flow =
            this.#flows.get(report.flowId) ?? emptyActivity(report.flowId);
        ActivityStore.RECORDERS[report.kind](flow, {
            report,
            at: now.toISOString()
        });
        this.#flows.delete(report.flowId);
        this.#flows.set(report.flowId, flow);
        this.#dropOldest();
    }

    /** One flow, or every tracked flow when flowId is omitted. */
    read(flowId?: string): FlowActivity[] {
        if (flowId === undefined) {
            return [...this.#flows.values()].map(copyOf);
        }
        const flow = this.#flows.get(flowId);
        return flow ? [copyOf(flow)] : [];
    }

    #dropOldest(): void {
        while (this.#flows.size > ACTIVITY_LIMITS.flows) {
            const oldest = this.#flows.keys().next().value;
            if (oldest === undefined) return;
            this.#flows.delete(oldest);
        }
    }

    private static recordError(flow: FlowActivity, input: TimedReport): void {
        flow.errorCount += 1;
        flow.lastErrorAt = input.at;
        flow.errors.unshift({
            at: input.at,
            nodeId: input.report.nodeId,
            nodeType: input.report.nodeType,
            ...(input.report.message === undefined
                ? {}
                : {message: input.report.message})
        });
        flow.errors.length = Math.min(
            flow.errors.length,
            ACTIVITY_LIMITS.errorsPerFlow
        );
    }
}

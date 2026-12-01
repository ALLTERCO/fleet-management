export type ActivityKind = 'run' | 'error';

export interface ActivityReport {
    flowId: string;
    nodeId: string;
    nodeType: string;
    kind: ActivityKind;
    message?: string;
}

interface ActivityError {
    at: string;
    nodeId: string;
    nodeType: string;
    message?: string;
}

export interface FlowActivity {
    flowId: string;
    lastRunAt?: string;
    runCount: number;
    errorCount: number;
    lastErrorAt?: string;
    errors: ActivityError[];
}

export type Recorder = (flow: FlowActivity, input: TimedReport) => void;

export interface TimedReport {
    report: ActivityReport;
    at: string;
}

import type {CounterName} from '@platform/observability/services/counters';
import type {
    CompletenessFinding,
    EmCompletenessSettings
} from './energyEmCompletenessService.types';

export type CallDb = (method: string, params: unknown) => Promise<unknown>;

export interface ChannelFinding extends CompletenessFinding {
    device: number;
    channel: number;
}

export interface EmCompletenessSweepDeps {
    callDb: CallDb;
    nowMs: number;
    settings: EmCompletenessSettings;
    incrementCounter?: (name: CounterName) => void;
    warn?: (finding: ChannelFinding) => void;
}

export interface MeterChannel {
    device: number;
    channel: number;
}

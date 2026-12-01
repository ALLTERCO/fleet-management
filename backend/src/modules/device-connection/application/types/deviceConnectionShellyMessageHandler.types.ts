import type {StatusValueInput as DevicesStatusValueInput} from '@modules/devices/public/types/devices.runtimeMessages.types';
import type {PathChange} from '@platform/rpc/types';

// `live`: device pushed the change. `reconnect`: connect snapshot vs held state
export type StatusObservation = 'live' | 'reconnect';

// The merge diff of one message and how it was observed.
export interface StatusDiff {
    changes: PathChange[];
    observation: StatusObservation;
}

// Pending buffer; `changes` is the diff vs in-memory state, the only previous-value source
export type PendingMessage = {
    organizationId?: string;
    ts: number;
    // Server receive time; fallback when the device omits a valid `ts`.
    receivedAtSec: number;
    deviceId: number;
    // Key the classifier uses to reach the parent's config and cache its tier-3/4 result
    shellyId: string;
    params: Record<string, unknown>;
    changes: PathChange[];
    observation: StatusObservation;
};

// One numeric status value queued for the timeline; devices declares it.
export type StatusValueInput = DevicesStatusValueInput;

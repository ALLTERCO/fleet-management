// The slot behind the ConsoleLogFanout for the plain exported functions that call it; the devices module fills it when Nest builds the provider.
// It is typed by the contract, so the fan-out and the delivery that it starts do not import each other.
import type {ConsoleLogPeerLine} from '../../../../../platform/redis/ports';

/** What ConsoleLogFanout offers its takers. */
export interface ConsoleLogFanoutContract {
    publishConsoleLogBatch(lines: readonly ConsoleLogPeerLine[]): void;
    peerBatch(lines: readonly unknown[]): ConsoleLogPeerLine[];
    startConsoleLogFanout(): Promise<boolean>;
}

const slot: {instance?: ConsoleLogFanoutContract} = {};

export function setConsoleLogFanout(
    instance: ConsoleLogFanoutContract | undefined
): void {
    slot.instance = instance;
}

/** The ConsoleLogFanout; throws while unset (before Nest built it). */
export function readyConsoleLogFanout(): ConsoleLogFanoutContract {
    if (!slot.instance) {
        throw new Error('consolelogfanout_not_ready');
    }
    return slot.instance;
}

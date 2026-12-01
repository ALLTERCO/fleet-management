import type {EmSyncBlock} from './energyEmSyncCoalescer.types';
import type {EmSyncRejectedRow} from './energyEmSyncRejectedRepository.types';

export interface RejectedSyncBlockStore {
    list(input: {
        devices: readonly number[];
        openOnly: boolean;
        limit: number;
    }): Promise<EmSyncRejectedRow[]>;
    countOpen(devices: readonly number[]): Promise<number>;
    get(input: {
        id: number;
        devices: readonly number[];
    }): Promise<{id: number; block: EmSyncBlock} | null>;
    take(input: {
        id: number;
        devices: readonly number[];
        by: string;
    }): Promise<{id: number; block: EmSyncBlock} | null>;
}

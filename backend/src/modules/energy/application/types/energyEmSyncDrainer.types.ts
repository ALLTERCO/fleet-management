import type {EmSyncAtomicWriteBatch} from './energyEmSyncCoalescer.types';

export type EmSyncBatchWriter = (
    batch: EmSyncAtomicWriteBatch
) => Promise<void>;

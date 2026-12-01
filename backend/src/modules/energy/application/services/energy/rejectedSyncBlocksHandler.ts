// Lists blocks PostgreSQL rejected and requeues one; scope as Energy.SyncStatus

import {DomainError} from '@platform/shared/errors/domainError';

import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {DEFAULT_LIMIT} from '../../utils/energyRejectedSyncBlocksHandler.util';
import {resolveScope} from './queryHandler';

import type {
    EnergyRejectedSyncBlocksParams,
    EnergyRejectedSyncBlocksResponse,
    EnergyRequeueRejectedSyncBlockParams,
    EnergyRequeueRejectedSyncBlockResponse
} from '@contracts/energy';
import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {EmSyncBlock} from '../../types/energyEmSyncCoalescer.types';
import type {RejectedSyncBlockStore} from '../../types/energyRejectedSyncBlocksHandler.types';

export async function handleRejectedSyncBlocks(
    validated: EnergyRejectedSyncBlocksParams,
    sender: SenderCapabilities,
    repo: EnergyRepository,
    store: RejectedSyncBlockStore
): Promise<EnergyRejectedSyncBlocksResponse> {
    if (validated.scope !== undefined && validated.devices !== undefined) {
        throw DomainError.invalidParams(
            'scope and devices are mutually exclusive'
        );
    }
    const resolved = await resolveScope(sender, validated, repo);
    const [rows, openCount] = await Promise.all([
        store.list({
            devices: resolved.internalIds,
            openOnly: validated.openOnly ?? true,
            limit: validated.limit ?? DEFAULT_LIMIT
        }),
        store.countOpen(resolved.internalIds)
    ]);
    return {
        openCount,
        blocks: rows.map((row) => ({
            ...row,
            shellyID: resolved.idMap[row.device] ?? ''
        }))
    };
}

export async function handleRequeueRejectedSyncBlock(
    validated: EnergyRequeueRejectedSyncBlockParams,
    sender: SenderCapabilities,
    repo: EnergyRepository,
    store: RejectedSyncBlockStore,
    enqueue: (block: EmSyncBlock) => Promise<boolean>
): Promise<EnergyRequeueRejectedSyncBlockResponse> {
    const resolved = await resolveScope(sender, {}, repo);
    const scope = {id: validated.id, devices: resolved.internalIds};
    const open = await store.get(scope);
    if (!open) throw DomainError.notFound('rejected_sync_block', validated.id);
    // Queue first, mark second; a double queue is harmless because append dedups
    const queued = await enqueue(open.block);
    if (!queued) {
        throw new DomainError('ServiceUnavailable', {
            message: 'em-sync buffer unavailable: buffer refused the block',
            details: {
                service: 'em-sync buffer',
                reason: 'buffer refused the block'
            }
        });
    }
    const taken = await store.take({
        ...scope,
        by: sender.getUserId?.() ?? 'unknown'
    });
    return {id: open.id, queued: taken !== null};
}

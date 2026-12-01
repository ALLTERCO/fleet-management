import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

import {INTERVAL_MS} from '../../utils/aiAssistantOperationRecovery.util';
import {MCP_OPERATION_MAINTENANCE_BATCH_SIZE} from '../../utils/aiAssistantOperationStore.util';
import {
    maintainOperationLeases,
    releaseOperationLeases
} from './operationStore';

import type {OperationLifecycleStore} from '../../types/aiAssistantOperationStore.types';

const MAX_BATCHES_PER_TURN = 10;

interface RecoveryDependencies extends OperationLifecycleStore {
    schedule(callback: () => void, delayMs: number): () => void;
    onError(): void;
}

/** Background work with a start and a stop, as the app boot drives it. */
interface McpOperationRecoveryBackgroundWork {
    start(): Promise<void>;
    stop(): Promise<void>;
}

@Injectable()
export class McpOperationRecovery
    implements McpOperationRecoveryBackgroundWork
{
    private readonly logger = getLogger('McpOperationRecovery');

    private readonly recovery = this.createOperationRecovery({
        maintain: maintainOperationLeases,
        release: releaseOperationLeases,
        schedule(callback, delayMs) {
            const timer = setTimeout(callback, delayMs);
            timer.unref();
            return () => clearTimeout(timer);
        },
        onError: () => {
            this.logger.warn(
                'MCP operation lease maintenance failed; retry scheduled'
            );
        }
    });

    public createOperationRecovery(deps: RecoveryDependencies) {
        let active = false;
        let pending: Promise<void> | undefined;
        let cancelTimer: (() => void) | undefined;
        let stopping: Promise<void> | undefined;

        async function maintain(): Promise<void> {
            let full = false;
            for (let batch = 0; batch < MAX_BATCHES_PER_TURN; batch++) {
                const result = await deps.maintain();
                full =
                    result.moreActive ||
                    [result.leasesRenewed, result.orphaned, result.purged].some(
                        (count) => count >= MCP_OPERATION_MAINTENANCE_BATCH_SIZE
                    );
                if (!active || !full) break;
            }
            if (active) schedule(full ? 0 : INTERVAL_MS);
        }

        function schedule(delayMs: number): void {
            cancelTimer = deps.schedule(() => {
                cancelTimer = undefined;
                if (!active) return;
                pending = maintain().catch(() => {
                    deps.onError();
                    if (active) schedule(INTERVAL_MS);
                });
            }, delayMs);
        }

        async function start(): Promise<void> {
            if (stopping) await stopping;
            if (active) return pending;
            active = true;
            pending = maintain().catch((error: unknown) => {
                active = false;
                throw error;
            });
            return pending;
        }

        async function stop(): Promise<void> {
            if (stopping) return stopping;
            if (!active) return;
            active = false;
            cancelTimer?.();
            cancelTimer = undefined;
            stopping = (async () => {
                await pending?.catch(() => undefined);
                // Expiry recovers any remainder without holding shutdown indefinitely.
                for (let batch = 0; batch < MAX_BATCHES_PER_TURN; batch++) {
                    if (
                        (await deps.release()) <
                        MCP_OPERATION_MAINTENANCE_BATCH_SIZE
                    )
                        break;
                }
            })();
            try {
                await stopping;
            } finally {
                stopping = undefined;
            }
        }

        return {start, stop};
    }

    public start(): Promise<void> {
        return this.recovery.start();
    }

    public stop(): Promise<void> {
        return this.recovery.stop();
    }
}

import {Injectable} from '@nestjs/common';

// Own module so the workers that receive replies and the notifier that asks for them do not import each other.

type Waiter = {resolve: (val: unknown) => unknown; reject: () => unknown};

/** What PluginMetadata offers its takers. */
interface PluginMetadataContract
    extends Pick<
        PluginMetadata,
        | 'nextMetadataId'
        | 'waitForMetadata'
        | 'stopWaitingForMetadata'
        | 'addMetadataFromPlugin'
        | 'cachedHasMetadataHandlers'
        | 'cacheHasMetadataHandlers'
        | 'invalidateMetadataHandlersCache'
    > {}

@Injectable()
export class PluginMetadata implements PluginMetadataContract {
    private readonly waiting = new Map<number, Waiter>();

    private lastId = 0;

    private hasHandlers: boolean | null = null;

    nextMetadataId(): number {
        const maxIdsToTry = this.waiting.size + 2;
        for (let attempts = 0; attempts < maxIdsToTry; attempts++) {
            const currentID = this.lastId;
            this.lastId =
                this.lastId >= Number.MAX_SAFE_INTEGER ? 0 : this.lastId + 1;
            if (!this.waiting.has(currentID)) return currentID;
        }
        throw new Error('No free plugin metadata IDs available');
    }

    waitForMetadata(id: number, waiter: Waiter): void {
        this.waiting.set(id, waiter);
    }

    stopWaitingForMetadata(id: number): void {
        this.waiting.delete(id);
    }

    addMetadataFromPlugin(metadataId: number, metadata: unknown) {
        const waiter = this.waiting.get(metadataId);
        if (waiter) {
            this.waiting.delete(metadataId);
            waiter.resolve(metadata);
        }
    }

    cachedHasMetadataHandlers(): boolean | null {
        return this.hasHandlers;
    }

    cacheHasMetadataHandlers(value: boolean): void {
        this.hasHandlers = value;
    }

    // A plugin started or stopped, so whether any answers must be read again.
    invalidateMetadataHandlersCache(): void {
        this.hasHandlers = null;
    }
}

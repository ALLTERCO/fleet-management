import type {EmSyncPushGroup} from '../../types/energyEmSyncPushBatcher.types';

// Pushes close together share one Redis call, each still admitted or refused whole

type BatchGroup = {entries: ReadonlyArray<unknown>};

interface EmSyncPushBatcherOptions<G extends BatchGroup = EmSyncPushGroup> {
    // Longest a push waits for others (ms); 0 shares only one event-loop turn.
    lingerMs: number;
    // Most entries in one call; a single larger push goes alone, whole.
    maxEntries: number;
    // true per group that was stored; a rejection refuses the whole call.
    append: (groups: G[]) => Promise<boolean[]>;
}

interface Pending<G> {
    group: G;
    answer: (stored: boolean) => void;
}

export class EmSyncPushBatcher<G extends BatchGroup = EmSyncPushGroup> {
    readonly #options: EmSyncPushBatcherOptions<G>;
    #pending: Pending<G>[] = [];
    #entries = 0;
    #timer: NodeJS.Timeout | undefined;

    constructor(options: EmSyncPushBatcherOptions<G>) {
        this.#options = options;
    }

    // true once the push is stored; false when it was refused or Redis failed.
    add(group: G): Promise<boolean> {
        const size = group.entries.length;
        if (
            this.#entries > 0 &&
            this.#entries + size > this.#options.maxEntries
        ) {
            this.#flush();
        }
        return new Promise((answer) => {
            this.#pending.push({group, answer});
            this.#entries += size;
            if (this.#entries >= this.#options.maxEntries) {
                this.#flush();
            } else if (!this.#timer) {
                this.#timer = setTimeout(
                    () => this.#flush(),
                    this.#options.lingerMs
                );
            }
        });
    }

    #flush(): void {
        clearTimeout(this.#timer);
        this.#timer = undefined;
        const batch = this.#pending;
        this.#pending = [];
        this.#entries = 0;
        if (batch.length === 0) return;
        this.#options.append(batch.map((p) => p.group)).then(
            (stored) => {
                for (const [i, p] of batch.entries()) {
                    p.answer(stored[i] === true);
                }
            },
            () => {
                for (const p of batch) p.answer(false);
            }
        );
    }
}

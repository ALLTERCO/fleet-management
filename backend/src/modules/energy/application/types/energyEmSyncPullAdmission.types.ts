// A place for one page: hold its real bytes once fetched, release once stored.
export interface EmSyncPage {
    hold(bytes: number): void;
    // Holds page bytes and its reservation; null if over budget or a nearer waiter wins
    passOn(bytes: number, next: EmSyncNextPage): EmSyncPage | null;
    release(): void;
}

interface EmSyncNextPage {
    deleteAtS: number;
    // A waiter deleting before this keeps its turn: urgent meters stay in order.
    urgentBeforeS: number;
}

export interface EmSyncPageWait {
    // A reclaimed pass gives its place up.
    signal?: AbortSignal;
    // Epoch ms after which the pass does not want a page
    deadlineMs?: number;
}

export interface EmSyncPullAdmissionStats {
    // Fetches the byte budget fits at once.
    places: number;
    pagesOut: number;
    heldBytes: number;
    pagesWaiting: number;
    writing: number;
    writesWaiting: number;
}

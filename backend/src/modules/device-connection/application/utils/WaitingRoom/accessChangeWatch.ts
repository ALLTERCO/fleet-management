import {Injectable} from '@nestjs/common';

// A row read is current only if no access change arrived mid-read; a peer's deny can win

interface AccessChangeEntry {
    readonly externalId: string;
    changed: boolean;
}

/** What AccessChangeWatch offers its takers. */
interface AccessChangeWatchContract
    extends Pick<
        AccessChangeWatch,
        'watchAccessChange' | 'endAccessChangeWatch' | 'noteAccessChange'
    > {}

@Injectable()
export class AccessChangeWatch implements AccessChangeWatchContract {
    // Entries live only while a read is in flight, so the map is bounded by concurrency
    private readonly watches = new Map<string, Set<AccessChangeEntry>>();

    watchAccessChange(externalId: string): AccessChangeEntry {
        const watch: AccessChangeEntry = {externalId, changed: false};
        const set = this.watches.get(externalId) ?? new Set();
        set.add(watch);
        this.watches.set(externalId, set);
        return watch;
    }

    endAccessChangeWatch(watch: AccessChangeEntry): void {
        const set = this.watches.get(watch.externalId);
        if (!set) return;
        set.delete(watch);
        if (set.size === 0) this.watches.delete(watch.externalId);
    }

    noteAccessChange(externalId: string): void {
        for (const watch of this.watches.get(externalId) ?? [])
            watch.changed = true;
    }
}

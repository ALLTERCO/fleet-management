import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

// Counts the database calls one piece of work issues, including the calls of
// the async work it starts, so a periodic job can report its cost per run.

interface DbCallTally {
    calls: number;
}

export interface CountedDbCalls<T> {
    result: T;
    calls: number;
}

/** What DatabaseCallCount offers its takers. */
export interface DatabaseCallCountContract
    extends Pick<DatabaseCallCount, 'count' | 'note'> {}

/** Counts the database calls of one piece of work. */
@Injectable()
export class DatabaseCallCount implements DatabaseCallCountContract {
    private readonly tallies = new AsyncLocalStorage<DbCallTally>();

    async count<T>(body: () => Promise<T>): Promise<CountedDbCalls<T>> {
        const tally: DbCallTally = {calls: 0};
        const result = await this.tallies.run(tally, body);
        return {result, calls: tally.calls};
    }

    note(): void {
        const tally = this.tallies.getStore();
        if (tally) tally.calls++;
    }
}

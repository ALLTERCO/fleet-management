import {Injectable} from '@nestjs/common';

function noop(): void {}

/** What KeyedSerialQueue offers its takers. */
export interface KeyedSerialQueueContract
    extends Pick<KeyedSerialQueue, 'runExclusive'> {}

@Injectable()
export class KeyedSerialQueue implements KeyedSerialQueueContract {
    // Runs async work one at a time per key; different keys run in parallel.

    private readonly tails = new Map<string, Promise<unknown>>();

    runExclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
        const previous = this.tails.get(key) ?? Promise.resolve();
        const run = previous.then(work, work);
        const tail = run.then(noop, noop);
        this.tails.set(key, tail);
        void tail.then(() => this.forgetIdleKey(key, tail));
        return run;
    }

    private forgetIdleKey(key: string, tail: Promise<unknown>): void {
        if (this.tails.get(key) === tail) this.tails.delete(key);
    }
}

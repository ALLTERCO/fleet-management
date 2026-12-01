// Bulkhead before the em-history connection share; waiting writes queue without a deadline

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getEmSyncWriteConnections} from '@platform/database/PostgresProvider';
import {setGauge} from '@platform/observability/Observability';
import {MAX_PAYLOAD_BYTES} from '@platform/web/services/ws/handlers/webAbstractWebsocketHandler.service';

import {METRIC} from '../../types/energyMetrics.types';
import {INITIAL_RESERVE_BYTES} from '../../utils/energyEmSyncPullAdmission.util';

import type {
    EmSyncPage,
    EmSyncPageWait,
    EmSyncPullAdmissionStats
} from '../../types/energyEmSyncPullAdmission.types';
import type {EmSyncPageWrite} from '../../types/energyEmSyncPullAdmissionDevice.types';

interface EmSyncPullAdmissionOptions {
    // Read at every hand-over so page writes follow what the pool grants em-history
    connections: () => number;
    // Bytes of pages in flight or not yet stored before new fetches wait.
    maxHeldBytes: number;
    // The most one fetch can bring; the reservation per fetch never exceeds it.
    answerMaxBytes: number;
}

interface PageWaiter {
    deleteAtS: number;
    seq: number;
    grant: (page: EmSyncPage | null) => void;
}

export class EmSyncPullAdmission {
    readonly #connections: () => number;
    readonly #maxHeldBytes: number;
    readonly #answerMaxBytes: number;
    // Reserved per fetch: the largest page seen, starting at INITIAL_RESERVE_BYTES.
    #reserveBytes: number;
    #pagesOut = 0;
    #heldBytes = 0;
    #writing = 0;
    #seq = 0;
    // Sorted by (deleteAtS, seq): the record the meter deletes first goes first.
    readonly #pageWaiters: PageWaiter[] = [];
    readonly #writeWaiters: EmSyncPageWrite[] = [];

    constructor(options: EmSyncPullAdmissionOptions) {
        this.#connections = options.connections;
        this.#maxHeldBytes = Math.max(1, options.maxHeldBytes);
        this.#answerMaxBytes = Math.max(0, options.answerMaxBytes);
        this.#reserveBytes = Math.min(
            this.#answerMaxBytes,
            INITIAL_RESERVE_BYTES
        );
    }

    stats(): EmSyncPullAdmissionStats {
        return {
            places: Math.max(
                1,
                Math.floor(this.#maxHeldBytes / Math.max(1, this.#reserveBytes))
            ),
            pagesOut: this.#pagesOut,
            heldBytes: this.#heldBytes,
            pagesWaiting: this.#pageWaiters.length,
            writing: this.#writing,
            writesWaiting: this.#writeWaiters.length
        };
    }

    // A place for one page; null when the pass gave up first.
    reservePage(
        deleteAtS: number,
        wait: EmSyncPageWait = {}
    ): Promise<EmSyncPage | null> {
        if (wait.signal?.aborted) return Promise.resolve(null);
        return new Promise((resolve) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const settle = (page: EmSyncPage | null): void => {
                clearTimeout(timer);
                wait.signal?.removeEventListener('abort', giveUp);
                resolve(page);
            };
            const waiter: PageWaiter = {
                deleteAtS,
                seq: ++this.#seq,
                grant: settle
            };
            const giveUp = (): void => {
                const at = this.#pageWaiters.indexOf(waiter);
                if (at < 0) return;
                this.#pageWaiters.splice(at, 1);
                this.#publish();
                settle(null);
            };
            if (wait.deadlineMs !== undefined) {
                timer = setTimeout(
                    giveUp,
                    Math.max(0, wait.deadlineMs - Date.now())
                );
            }
            wait.signal?.addEventListener('abort', giveUp, {once: true});
            this.#insertPageWaiter(waiter);
            this.#pumpPages();
        });
    }

    // Runs once a connection is free, in arrival order, unless an earlier write takes it first
    write(write: EmSyncPageWrite): void {
        this.#writeWaiters.push(write);
        this.#pumpWrites();
    }

    #writeLimit(): number {
        return Math.max(1, Math.floor(this.#connections()));
    }

    #insertPageWaiter(waiter: PageWaiter): void {
        const at = this.#pageWaiters.findIndex(
            (w) => w.deleteAtS > waiter.deleteAtS
        );
        if (at < 0) this.#pageWaiters.push(waiter);
        else this.#pageWaiters.splice(at, 0, waiter);
    }

    // One page always runs, so a budget below one answer cannot stall pulls.
    #fits(): boolean {
        return (
            this.#pagesOut === 0 ||
            this.#heldBytes + this.#reserveBytes <= this.#maxHeldBytes
        );
    }

    #pumpPages(): void {
        while (this.#pageWaiters.length > 0 && this.#fits()) {
            const waiter = this.#pageWaiters.shift() as PageWaiter;
            this.#pagesOut++;
            waiter.grant(this.#page());
        }
        this.#publish();
    }

    #page(): EmSyncPage {
        let held = this.#reserveBytes;
        let released = false;
        this.#heldBytes += held;
        const hold = (bytes: number): void => {
            if (released) return;
            this.#learn(bytes);
            this.#heldBytes += bytes - held;
            held = bytes;
            this.#pumpPages();
        };
        return {
            hold,
            passOn: (bytes, next) => {
                const head = this.#pageWaiters[0];
                if (
                    released ||
                    this.#heldBytes - held + bytes + this.#reserveBytes >
                        this.#maxHeldBytes ||
                    (head !== undefined &&
                        head.deleteAtS <
                            Math.min(next.deleteAtS, next.urgentBeforeS))
                ) {
                    hold(bytes);
                    return null;
                }
                this.#learn(bytes);
                this.#heldBytes += bytes - held;
                held = bytes;
                this.#pagesOut++;
                return this.#page();
            },
            release: () => {
                if (released) return;
                released = true;
                this.#heldBytes -= held;
                this.#pagesOut--;
                this.#pumpPages();
            }
        };
    }

    // A bigger page raises the reservation for every later fetch.
    #learn(bytes: number): void {
        if (bytes > this.#reserveBytes) {
            this.#reserveBytes = Math.min(this.#answerMaxBytes, bytes);
        }
    }

    #pumpWrites(): void {
        while (
            this.#writeWaiters.length > 0 &&
            this.#writing < this.#writeLimit()
        ) {
            this.#writing++;
            const head = this.#writeWaiters.shift() as EmSyncPageWrite;
            void head.store(this.#writeWaiters).finally(() => {
                this.#writing--;
                this.#pumpWrites();
            });
        }
        this.#publish();
    }

    #publish(): void {
        setGauge(METRIC.emSyncPullPagesOut, this.#pagesOut);
        setGauge(METRIC.emSyncPullPagesWaiting, this.#pageWaiters.length);
        setGauge(METRIC.emSyncPullWritesWaiting, this.#writeWaiters.length);
    }
}

/** What EmSyncPullAdmissionService offers its takers. */
interface EmSyncPullAdmissionServiceContract
    extends Pick<EmSyncPullAdmissionService, 'getEmSyncPullAdmission'> {}

@Injectable()
export class EmSyncPullAdmissionService
    implements EmSyncPullAdmissionServiceContract
{
    private shared: EmSyncPullAdmission | undefined;

    // One per process: the em-history share is a per-process pool limit.
    getEmSyncPullAdmission(): EmSyncPullAdmission {
        if (!this.shared) {
            this.shared = new EmSyncPullAdmission({
                connections: () => getEmSyncWriteConnections('em-history'),
                maxHeldBytes: tuning.energy.emSyncPullMaxHeldBytes,
                // The ws maxPayload of device sockets: the largest answer one fetch can bring.
                answerMaxBytes: MAX_PAYLOAD_BYTES
            });
        }
        return this.shared;
    }
}

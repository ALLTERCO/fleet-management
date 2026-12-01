// Folds a stream of routine events into one log line per interval: how many
// there were and the worst one. The first event logs at once, so a new problem
// shows without waiting. now() is injected so tests are deterministic.
// A timer calls flushDue() so a stream that goes quiet still reports its last window.

export interface IntervalSummaryLine {
    count: number;
    worst: string;
}

export class IntervalSummary {
    readonly #intervalMs: number;
    readonly #now: () => number;
    #lastEmitMs = Number.NEGATIVE_INFINITY;
    #count = 0;
    #worstScore = Number.NEGATIVE_INFINITY;
    #worst = '';

    constructor(intervalMs: number, now: () => number = Date.now) {
        this.#intervalMs = intervalMs;
        this.#now = now;
    }

    // describe() runs only for a new worst, so routine events format nothing.
    add(score: number, describe: () => string): IntervalSummaryLine | null {
        this.#count++;
        if (score > this.#worstScore) {
            this.#worstScore = score;
            this.#worst = describe();
        }
        return this.flushDue();
    }

    flushDue(): IntervalSummaryLine | null {
        const now = this.#now();
        if (this.#count === 0 || now - this.#lastEmitMs < this.#intervalMs) {
            return null;
        }
        const line = {count: this.#count, worst: this.#worst};
        this.#lastEmitMs = now;
        this.#count = 0;
        this.#worstScore = Number.NEGATIVE_INFINITY;
        this.#worst = '';
        return line;
    }
}

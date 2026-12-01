import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

/** A typed key for one value carried along async work; identity, not name, tells two slots apart. */
export interface ContextSlot<T> {
    readonly name: string;
    // Carries T for the compiler only; never set.
    readonly _type?: T;
}

/** A new slot; declare it once next to the code that owns the value. */
export function contextSlot<T>(name: string): ContextSlot<T> {
    return Object.freeze({name});
}

// One link per run: a lookup walks a short chain, so a run never copies the outer values.
interface Frame {
    readonly slot: ContextSlot<unknown>;
    readonly value: unknown;
    readonly parent: Frame | undefined;
}

/** The one async context of the process: every request-, transaction- or work-scoped value is a slot in it. */
@Injectable()
export class RequestContext {
    private readonly storage = new AsyncLocalStorage<Frame>();

    /** Runs fn with slot set to value; other slots keep their outer values, and the outer value returns after fn. */
    public run<T, R>(slot: ContextSlot<T>, value: T, fn: () => R): R {
        return this.storage.run(
            {slot, value, parent: this.storage.getStore()},
            fn
        );
    }

    /** The innermost value of slot in the current async work, or undefined outside any run that set it. */
    public get<T>(slot: ContextSlot<T>): T | undefined {
        for (let f = this.storage.getStore(); f; f = f.parent) {
            if (f.slot === slot) return f.value as T;
        }
        return undefined;
    }

    /** Runs fn with no slot set, so work started now (a shared timer, a queue) never inherits the caller's values. */
    public exit<R>(fn: () => R): R {
        return this.storage.exit(fn);
    }
}

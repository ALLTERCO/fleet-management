import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

// Who is waiting for a database connection. A user request is foreground;
// everything else (device events, alerts, journals, timers) is background.
export type DbWorkPriority = 'foreground' | 'background';

interface DbWorkScope {
    active: boolean;
    // Requests awaiting this detached work; each lends it its priority.
    joinedBy: DbWorkScope[];
}

/** What DatabaseWorkPriority offers its takers. */
export interface DatabaseWorkPriorityContract
    extends Pick<
        DatabaseWorkPriority,
        | 'runAsForeground'
        | 'runAsBackground'
        | 'join'
        | 'current'
        | 'runAsWorkload'
        | 'currentWorkload'
    > {}

/** Tells foreground (user) database work from background work, and which workload a call belongs to, across async calls. */
@Injectable()
export class DatabaseWorkPriority implements DatabaseWorkPriorityContract {
    private readonly workScope = new AsyncLocalStorage<DbWorkScope>();
    private readonly detachedScopes = new WeakMap<
        Promise<unknown>,
        DbWorkScope
    >();
    // Which kind of work this is, for per-kind connection caps (alerts, energy
    // saves). Unlabelled work has no cap of its own.
    private readonly workloadScope = new AsyncLocalStorage<string>();

    private isForeground(scope: DbWorkScope | undefined): boolean {
        if (!scope) return false;
        return scope.active || scope.joinedBy.some((s) => this.isForeground(s));
    }

    // Marks the body as user work. The mark ends with the body, so timers and
    // fire-and-forget work it started run as background once it has answered.
    async runAsForeground<T>(body: () => Promise<T>): Promise<T> {
        const scope: DbWorkScope = {active: true, joinedBy: []};
        try {
            return await this.workScope.run(scope, body);
        } finally {
            scope.active = false;
        }
    }

    // Work a request starts but does not wait for, so it never holds the
    // foreground reserve, even while that request is still running.
    runAsBackground<T>(body: () => Promise<T>): Promise<T> {
        const scope: DbWorkScope = {active: false, joinedBy: []};
        const work = this.workScope.run(scope, body);
        this.detachedScopes.set(work, scope);
        return work;
    }

    // A request that waits on detached work lends it foreground until the request
    // ends; otherwise the request would queue behind its own background work.
    join<T>(work: Promise<T>): Promise<T> {
        const scope = this.detachedScopes.get(work);
        const joiner = this.workScope.getStore();
        if (scope && joiner && this.isForeground(joiner)) {
            scope.joinedBy = scope.joinedBy.filter((s) => this.isForeground(s));
            scope.joinedBy.push(joiner);
        }
        return work;
    }

    current(): DbWorkPriority {
        return this.isForeground(this.workScope.getStore())
            ? 'foreground'
            : 'background';
    }

    runAsWorkload<T>(workload: string, body: () => Promise<T>): Promise<T> {
        return this.workloadScope.run(workload, body);
    }

    currentWorkload(): string | undefined {
        return this.workloadScope.getStore();
    }
}

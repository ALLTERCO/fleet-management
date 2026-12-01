// Lets a method add facts to the audit row of its own call without changing
// the params it was given. Keyed by the params object the dispatcher holds.
import {Injectable} from '@nestjs/common';

/** One store per Nest app: the facade module provides it once and shares it. */
@Injectable()
export class AuditParamExtras {
    private readonly extras = new WeakMap<object, Record<string, unknown>>();

    public addAuditExtras(
        params: unknown,
        added: Record<string, unknown>
    ): void {
        if (typeof params !== 'object' || params === null) return;
        this.extras.set(params, {...this.extras.get(params), ...added});
    }

    public withAuditExtras<T>(params: T): T {
        if (typeof params !== 'object' || params === null) return params;
        const added = this.extras.get(params);
        return added ? ({...params, ...added} as T) : params;
    }
}

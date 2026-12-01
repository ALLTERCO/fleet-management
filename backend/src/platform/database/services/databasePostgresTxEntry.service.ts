// Plain-function entry for the callers that cannot take the transaction runner by constructor yet.
import {databasePostgresTx} from './ports/postgresTx.slot';

import type {PostgresTxContext} from './databasePostgresTx.service';

export type {PostgresTxContext};

// Backward-compatible: callers that only need txId keep their signature.
export function withPostgresTransaction<T>(
    fn: (txId: number, ctx: PostgresTxContext) => Promise<T>
): Promise<T> {
    return databasePostgresTx().run(fn);
}

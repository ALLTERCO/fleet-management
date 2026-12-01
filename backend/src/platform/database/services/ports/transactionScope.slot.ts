// The slot behind the open-transaction tracker; the Nest provider is the same instance.

import {DatabaseTransactionScopeFactory} from '../databaseTransactionScopeFactory.service';

import type {DatabaseTransactionScope} from '../databaseTransactionScope.service';

const slot: {instance?: DatabaseTransactionScope} = {};

/** The open-transaction tracker; created on first use so callers before boot and tests still work. */
export function databaseTransactionScope(): DatabaseTransactionScope {
    slot.instance ??= DatabaseTransactionScopeFactory.create();
    return slot.instance;
}

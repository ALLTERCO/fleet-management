// The slot behind the transaction runner; the Nest provider is the same instance.

import {DatabasePostgresTxFactory} from '../databasePostgresTxFactory.service';

import type {DatabasePostgresTx} from '../databasePostgresTx.service';

const slot: {instance?: DatabasePostgresTx} = {};

/** The transaction runner; created on first use so callers before boot and tests still work. */
export function databasePostgresTx(): DatabasePostgresTx {
    slot.instance ??= DatabasePostgresTxFactory.create();
    return slot.instance;
}

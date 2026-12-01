// Port for bill quotes to ask alerts for a bill held by the counter check; app wires it
import type {BillCounterHold} from '../types/energy.billCounterHold.types';

/** The bill-hold alerts energy forwards to alerts-notifications. */
export abstract class EnergyBillCounterHoldAlerts {
    /** Raises one alert per held channel, direction and period (deduped by the alert side). */
    public abstract reportBillCounterHolds(hold: BillCounterHold): void;
}

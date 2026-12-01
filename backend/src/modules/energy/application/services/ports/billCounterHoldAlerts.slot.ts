// The slot behind energy's bill-hold alert port; app wiring fills it before boot.
import type {EnergyBillCounterHoldAlerts} from '../../../public/ports/energy.billCounterHoldAlerts.port';
import type {BillCounterHold} from '../../../public/types/energy.billCounterHold.types';

// One slot, filled by app wiring before boot.
const slot: {alerts?: EnergyBillCounterHoldAlerts} = {};

export function setEnergyBillCounterHoldAlerts(
    alerts: EnergyBillCounterHoldAlerts | undefined
): void {
    slot.alerts = alerts;
}

/** Sends the hold to alerts-notifications; a no-op while unset (an alert, nothing is granted). */
export function reportBillCounterHolds(hold: BillCounterHold): void {
    slot.alerts?.reportBillCounterHolds(hold);
}

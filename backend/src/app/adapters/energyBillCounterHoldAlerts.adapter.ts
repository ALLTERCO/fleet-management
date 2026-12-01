import {Injectable} from '@nestjs/common';

import {BillCounterHoldReporter} from '../../modules/alerts-notifications/application/services/alert/billCounterHold';
import {EnergyBillCounterHoldAlerts} from '../../modules/energy/public/ports/energy.billCounterHoldAlerts.port';

import type {BillCounterHold} from '../../modules/energy/public/types/energy.billCounterHold.types';

/** energy's bill-hold alert port over alerts-notifications' bill counter-hold alerts. */
@Injectable()
export class EnergyBillCounterHoldAlertsAdapter
    implements EnergyBillCounterHoldAlerts
{
    constructor(private readonly reporter: BillCounterHoldReporter) {}

    public reportBillCounterHolds(hold: BillCounterHold): void {
        this.reporter.reportBillCounterHolds(hold);
    }
}

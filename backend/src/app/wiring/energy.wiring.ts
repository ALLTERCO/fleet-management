// The energy module's workers that the app boot starts and stops, and the names of its RPC namespaces.

import {
    GAS_CONVERSION_RPC,
    TARIFF_RPC
} from '../../modules/energy/energy.module';

export {EmSyncDrainer} from '../../modules/energy/application/services/device/emSyncDrainer';
export {EmStatsOverflowDrainer} from '../../modules/energy/application/services/emStatsOverflowDrainer';
export {EnergyRollup} from '../../modules/energy/application/services/energyRollup';
export {BaselineScheduler} from '../../modules/energy/application/workers/baselineScheduler';
export {EmCompletenessScheduler} from '../../modules/energy/application/workers/emCompletenessScheduler';
export {EnergyRollupWorkers} from '../../modules/energy/application/workers/energyRollupWorker';
export {LiveTariffPullScheduler} from '../../modules/energy/application/workers/tariff/liveTariffPullScheduler';

/** The RPC namespaces energy registers at their own place in the boot order. */
export const ENERGY_RPC_NAMESPACES = {
    gasConversion: GAS_CONVERSION_RPC.namespace,
    tariff: TARIFF_RPC.namespace
} as const;

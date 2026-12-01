import {createHash} from 'node:crypto';

import type {TariffSpec} from '@contracts/tariff';

/** Raise when the pricing code changes what a stored row holds: every row then reads live until rebuilt. */
const COST_DAY_ENGINE_VERSION = 1;

export const STEP_MS = 15 * 60_000;

/** The billing zone of a channel's days: its import tariff's, else its export tariff's, else the organization's. */
export function costDayZone(
    importTariff: TariffSpec | null,
    exportTariff: TariffSpec | null,
    organizationZone: string
): string {
    return importTariff?.timezone ?? exportTariff?.timezone ?? organizationZone;
}

/** What priced a row; any change to a tariff, the zone or the engine makes it stale. */
export function costDayIdentity(
    importTariff: TariffSpec | null,
    exportTariff: TariffSpec | null,
    zone: string
): Buffer {
    return createHash('sha256')
        .update(
            JSON.stringify([
                COST_DAY_ENGINE_VERSION,
                importTariff,
                exportTariff,
                zone
            ])
        )
        .digest();
}

/** The identity of a row the job could not price; it never matches a priced one. */
export function costDayErrorIdentity(zone: string): Buffer {
    return createHash('sha256')
        .update(JSON.stringify([COST_DAY_ENGINE_VERSION, 'error', zone]))
        .digest();
}

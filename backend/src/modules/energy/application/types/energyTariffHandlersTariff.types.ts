import {type TariffWindowSpec} from '@contracts/tariff.js';

/** Structural sender contract so tests can pass a plain object */
export interface TariffSenderCapabilities {
    getOrganizationId(): string | undefined;
}

export type WindowTimes = Pick<TariffWindowSpec, 'startTime' | 'endTime'>;

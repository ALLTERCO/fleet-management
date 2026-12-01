import {type TariffDemandSeasonSpec} from '@contracts/tariff';

import type {TariffDemandSample} from '../../public/types/energy.tariffCharges.types';

export function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

export function roundCurrency(value: number, fractionDigits: number): number {
    const scale = 10 ** fractionDigits;
    return Math.round(value * scale) / scale;
}

export function parseMinute(hhmm: string): number {
    const [hour, minute] = hhmm.split(':').map(Number);
    return hour * 60 + minute;
}

export function seasonContains(
    season: TariffDemandSeasonSpec,
    md: string
): boolean {
    if (season.startMonthDay <= season.endMonthDay) {
        return md >= season.startMonthDay && md <= season.endMonthDay;
    }
    return md >= season.startMonthDay || md <= season.endMonthDay;
}

export function peak(samples: readonly TariffDemandSample[]): {
    value: number;
    at: Date | null;
} {
    let best: TariffDemandSample | null = null;
    for (const sample of samples) {
        if (!best || sample.value > best.value) best = sample;
    }
    return {value: best?.value ?? 0, at: best?.at ?? null};
}

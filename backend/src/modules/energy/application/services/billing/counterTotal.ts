// A bill's energy totals from the meter counter, checked against the minutes (decision em-billing-counter-total, rules 2, 6, 7, 8).

import {roundCurrencyAmount} from '@contracts/_currency';
import {Injectable} from '@nestjs/common';

import type {
    BillQuoteCounterLine,
    BillQuoteCounterWindow
} from '@contracts/bill';
import type {
    CounterBillTotals,
    CounterDirectionTotals,
    CounterPricing
} from '../../types/energyCounterTotal.types';
import type {
    EmCounterEnergy,
    EmCounterStatus
} from '../../types/energyEmCounterEnergy.types';
import type {EnergyPricingChannelWindow} from '../../types/energyQueryPricing.types';

type CounterChannelStatus =
    | EmCounterStatus
    | 'minutes_above_counter'
    | 'counter_above_minutes';

interface CounterChannel {
    device: number;
    channel: number;
    status: CounterChannelStatus;
    counterWh: number | null;
    minuteWh: number;
    edgeUncertaintyWh: number;
    breaks: number;
}

interface CounterComparison {
    channels: CounterChannel[];
    held: CounterChannel[];
}

// Counter above the band is held unless meter-reported gaps at peak 15-minute use could carry it: a swap or a fault must not bill as use.

// Per channel, so one channel's gap is never priced at another channel's windows.

interface WindowTally {
    band: BillQuoteCounterWindow['band'];
    price: number | null;
    quantity: number;
    amount: number;
}

interface LineTally {
    quantity: number;
    unpriced: number;
    amount: number;
    windows: Map<string, WindowTally>;
}

const NO_MINUTES: EnergyPricingChannelWindow = {
    device: 0,
    channel: 0,
    direction: 'import',
    price: null,
    band: null,
    quantity: 1
};

/** What CounterTotal offers its takers. */
interface CounterTotalContract
    extends Pick<
        CounterTotal,
        'compareCounterWithMinutes' | 'counterDirection' | 'counterBillTotals'
    > {}

/** The meter counter checked against the minutes, and the bill totals it gives. */
@Injectable()
export class CounterTotal implements CounterTotalContract {
    // Over all known minutes so unpriced share never lands on a priced window; block tariffs not re-tiered

    // A held direction is never billed as is (rule 6): its totals are null.
    private static readonly UNKNOWN_STATUSES: ReadonlySet<CounterChannelStatus> =
        new Set([
            'start_unknown',
            'end_unknown',
            'edges_unknown',
            'break_unbridged'
        ]);

    public compareCounterWithMinutes(input: {
        counters: readonly EmCounterEnergy[];
        /** Minute energy in Wh, keyed `${device}|${channel}`. */
        minuteWh: ReadonlyMap<string, number>;
        tolerancePct: number;
    }): CounterComparison {
        const channels = input.counters.map((counter) =>
            this.classifyChannel(counter, input)
        );
        return {
            channels,
            held: channels.filter(
                (c) =>
                    c.status === 'minutes_above_counter' ||
                    c.status === 'counter_above_minutes'
            )
        };
    }

    private classifyChannel(
        counter: EmCounterEnergy,
        input: {minuteWh: ReadonlyMap<string, number>; tolerancePct: number}
    ): CounterChannel {
        const minuteWh =
            input.minuteWh.get(`${counter.device}|${counter.channel}`) ?? 0;
        const base = {
            device: counter.device,
            channel: counter.channel,
            counterWh: counter.counterWh,
            minuteWh,
            edgeUncertaintyWh: counter.edgeUncertaintyWh,
            breaks: counter.breaks
        };
        if (counter.status !== 'known' || counter.counterWh === null) {
            return {...base, status: counter.status};
        }
        const band =
            (input.tolerancePct / 100) * Math.max(counter.counterWh, minuteWh);
        const gapSupportWh = (counter.peakBlockWh * counter.gapS) / 900;
        if (minuteWh > counter.counterWh + band) {
            return {...base, status: 'minutes_above_counter'};
        }
        if (counter.counterWh > minuteWh + band + gapSupportWh) {
            return {...base, status: 'counter_above_minutes'};
        }
        return {...base, status: 'known'};
    }

    public counterDirection(input: {
        comparison: CounterComparison;
        windows: readonly EnergyPricingChannelWindow[];
        storedUnitsPerBilledUnit: number;
        currency: string | null;
        idMap: Readonly<Record<number, string>>;
    }): CounterDirectionTotals {
        const toBilled = (wh: number) =>
            this.quantity(wh / input.storedUnitsPerBilledUnit);
        const known = input.comparison.channels.filter(
            (c) => c.status === 'known' && c.counterWh !== null
        );
        const lines = new Map<BillQuoteCounterLine['basis'], LineTally>();
        for (const channel of known) {
            const diff = toBilled((channel.counterWh ?? 0) - channel.minuteWh);
            if (Math.abs(diff) <= 1e-12) continue;
            const basis =
                diff > 0 ? 'estimated_split' : 'reconciliation_difference';
            const tally = lines.get(basis) ?? this.newTally();
            lines.set(basis, tally);
            this.splitChannel(
                tally,
                diff,
                this.windowsOf(input.windows, channel)
            );
        }
        const publicLines = [...lines.entries()].map(([basis, tally]) =>
            this.publicLine(basis, tally, input.currency)
        );
        const tallies = [...lines.values()];
        return {
            held: input.comparison.held.length > 0,
            quantityDelta: this.quantity(
                this.sum(tallies.map((t) => t.quantity))
            ),
            unpricedDelta: this.quantity(
                this.sum(tallies.map((t) => t.unpriced))
            ),
            amountDelta: this.sum(tallies.map((t) => t.amount)),
            section: this.counterSection(input, known, publicLines)
        };
    }

    private counterSection(
        input: {
            comparison: CounterComparison;
            storedUnitsPerBilledUnit: number;
            idMap: Readonly<Record<number, string>>;
        },
        known: readonly CounterChannel[],
        lines: CounterDirectionTotals['section']['lines']
    ): CounterDirectionTotals['section'] {
        const toBilled = (wh: number) =>
            this.quantity(wh / input.storedUnitsPerBilledUnit);
        return {
            counterQuantity: toBilled(
                this.sum(known.map((c) => c.counterWh ?? 0))
            ),
            minuteQuantity: toBilled(this.sum(known.map((c) => c.minuteWh))),
            edgeUncertaintyQuantity: toBilled(
                this.sum(known.map((c) => c.edgeUncertaintyWh))
            ),
            lines,
            channels: input.comparison.channels.map((c) => ({
                device: input.idMap[c.device] ?? String(c.device),
                channel: c.channel,
                status: c.status,
                counterQuantity:
                    c.counterWh === null ? null : toBilled(c.counterWh),
                minuteQuantity: toBilled(c.minuteWh),
                edgeUncertaintyQuantity: toBilled(c.edgeUncertaintyWh),
                breaks: c.breaks
            }))
        };
    }

    private newTally(): LineTally {
        return {quantity: 0, unpriced: 0, amount: 0, windows: new Map()};
    }

    private windowsOf(
        windows: readonly EnergyPricingChannelWindow[],
        channel: CounterChannel
    ): EnergyPricingChannelWindow[] {
        return windows.filter(
            (w) =>
                w.device === channel.device &&
                w.channel === channel.channel &&
                w.quantity > 0
        );
    }

    private splitChannel(
        tally: LineTally,
        diff: number,
        channelWindows: readonly EnergyPricingChannelWindow[]
    ): void {
        tally.quantity += diff;
        const windows =
            channelWindows.length > 0 ? channelWindows : [NO_MINUTES];
        const known = this.sum(windows.map((w) => w.quantity));
        for (const w of windows) {
            const part = (diff * w.quantity) / known;
            const key = `${w.band ?? ''}|${w.price ?? 'unpriced'}`;
            const seen = tally.windows.get(key) ?? {
                band: w.band,
                price: w.price,
                quantity: 0,
                amount: 0
            };
            seen.quantity += part;
            tally.windows.set(key, seen);
            if (w.price === null) {
                tally.unpriced += part;
                continue;
            }
            seen.amount += part * w.price;
            tally.amount += part * w.price;
        }
    }

    private publicLine(
        basis: BillQuoteCounterLine['basis'],
        tally: LineTally,
        currency: string | null
    ): BillQuoteCounterLine {
        return {
            basis,
            quantity: this.quantity(tally.quantity),
            amount:
                Math.abs(tally.unpriced) > 1e-12
                    ? null
                    : roundCurrencyAmount(tally.amount, currency),
            windows: [...tally.windows.values()]
                .sort((a, b) => (b.price ?? -Infinity) - (a.price ?? -Infinity))
                .map((w) => ({
                    band: w.band,
                    price: w.price,
                    quantity: this.quantity(w.quantity),
                    amount:
                        w.price === null
                            ? null
                            : roundCurrencyAmount(w.amount, currency)
                }))
        };
    }

    /** The pricing figures the counter totals adjust. */

    public counterBillTotals(input: {
        pricing: CounterPricing;
        import: CounterDirectionTotals | null;
        export: CounterDirectionTotals | null;
    }): CounterBillTotals {
        const {pricing} = input;
        const holds: CounterBillTotals['holds'] = [];
        const imp = input.import;
        const exp = input.export;
        holds.push(
            ...this.directionHolds(
                imp,
                'em',
                'usage',
                pricing.status === 'priced'
            )
        );
        holds.push(
            ...this.directionHolds(
                exp,
                'em_export',
                'returned',
                pricing.exportCredit !== null
            )
        );
        const importHeld = imp?.held === true;
        const exportHeld = exp?.held === true;
        const add = (value: number, delta: number) =>
            this.quantity(value + delta);
        const money = (value: number, delta: number) =>
            roundCurrencyAmount(value + delta, pricing.currency);
        const priced = (imp?.quantityDelta ?? 0) - (imp?.unpricedDelta ?? 0);
        return {
            quantity: importHeld
                ? null
                : add(pricing.consumptionQuantity, imp?.quantityDelta ?? 0),
            pricedQuantity: importHeld
                ? null
                : add(pricing.coveredConsumptionQuantity, priced),
            unpricedQuantity: importHeld
                ? null
                : add(
                      pricing.unpricedConsumptionQuantity,
                      imp?.unpricedDelta ?? 0
                  ),
            usageCharge:
                importHeld || pricing.energyCost === null
                    ? null
                    : money(pricing.energyCost, imp?.amountDelta ?? 0),
            coveredUsageCharge: importHeld
                ? null
                : money(pricing.coveredEnergyCost, imp?.amountDelta ?? 0),
            returnedQuantity: exportHeld
                ? null
                : add(pricing.returnedQuantity, exp?.quantityDelta ?? 0),
            exportCredit:
                exportHeld || pricing.exportCredit === null
                    ? null
                    : money(pricing.exportCredit, exp?.amountDelta ?? 0),
            counterEnergy: {
                basis: 'meter_counter',
                import: imp?.section ?? null,
                export: exp?.section ?? null
            },
            holds
        };
    }

    private directionHolds(
        totals: CounterDirectionTotals | null,
        prefix: 'em' | 'em_export',
        noun: 'usage' | 'returned',
        priced: boolean
    ): Array<{code: string; message: string}> {
        if (!totals) return [];
        const holds: Array<{code: string; message: string}> = [];
        const count = (status: CounterChannelStatus) =>
            totals.section.channels.filter((c) => c.status === status).length;
        const above = count('minutes_above_counter');
        const below = count('counter_above_minutes');
        const unknown = totals.section.channels.filter((c) =>
            CounterTotal.UNKNOWN_STATUSES.has(c.status)
        ).length;
        // A billed channel whose counter is not known would bill from minutes alone, which the counter cannot confirm.
        if (unknown > 0) {
            holds.push({
                code: `${prefix}_counter_unknown`,
                message: `The meter counter of ${unknown} channel(s) is not known at a period edge or across a break, listed in counterEnergy. The ${noun} total cannot be confirmed.`
            });
        }
        if (above > 0) {
            holds.push({
                code: `${prefix}_minutes_exceed_counter`,
                message: `The ${noun} minute records of ${above} channel(s) exceed the meter counter beyond the tolerance. The ${noun} total is held.`
            });
        }
        if (below > 0) {
            holds.push({
                code: `${prefix}_counter_exceeds_minutes`,
                message: `The meter counter of ${below} channel(s) rose more than the ${noun} minute records and the meter's own gaps can explain. The ${noun} total is held.`
            });
        }
        if (priced && Math.abs(totals.unpricedDelta) > 1e-12) {
            holds.push({
                code: `${prefix}_counter_split_unavailable`,
                message: `Counter ${noun} energy has no priced minute records to split it by, so its price is not known.`
            });
        }
        return holds;
    }

    private quantity(value: number): number {
        return +value.toFixed(12);
    }

    private sum(values: readonly number[]): number {
        return values.reduce((total, value) => total + value, 0);
    }
}

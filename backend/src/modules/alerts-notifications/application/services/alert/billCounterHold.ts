// A held bill total raises one system alert per channel, direction and period, through the system_health path.

import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {fireAndForget} from '../../../../../platform/shared/services/fireAndForget';
import {boundedLogDedupeSet} from '../../../../../platform/shared/utils/boundedLogDedupeSet';
import {AlertEngine} from '../AlertEngine';

export interface BillCounterHoldChannel {
    device: string;
    channel: number;
    direction: 'import' | 'export';
    status: 'minutes_above_counter' | 'counter_above_minutes';
    counterWh: number | null;
    minuteWh: number;
}

export interface BillCounterHold {
    organizationId: string;
    from: Date;
    to: Date;
    channels: readonly BillCounterHoldChannel[];
}

/** What the bill counter-hold reporter offers its takers. */
export interface BillCounterHoldReports {
    reportBillCounterHolds(
        hold: BillCounterHold,
        report?: AlertEngine['reportSystemHealth']
    ): void;
}

/** Sends one system alert per held bill check; Nest-built, so its dedupe sets live as long as the app. */
@Injectable()
export class BillCounterHoldReporter implements BillCounterHoldReports {
    // shortcut: deduped per process, so another process may count the same hold once more; move to a shared store when the metric must be exact fleet-wide.
    private readonly reported = boundedLogDedupeSet({maxEntries: 10_000});
    // Holds being reported now, so quotes in parallel send one alert.
    private readonly pending = new Set<string>();

    public constructor(
        private readonly engine: AlertEngine,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public reportBillCounterHolds(
        hold: BillCounterHold,
        report: AlertEngine['reportSystemHealth'] = this.engine.reportSystemHealth.bind(
            this.engine
        )
    ): void {
        for (const channel of hold.channels) {
            const check = holdCheck(hold, channel);
            const key = `${hold.organizationId}|${check}`;
            if (this.reported.has(key) || this.pending.has(key)) continue;
            this.pending.add(key);
            // Recorded only once the alert is stored, so a failed report is sent again on the next quote.
            fireAndForget('bill_counter_hold_alert', async () => {
                try {
                    await report(hold.organizationId, {
                        status: 'firing',
                        check,
                        title: 'A bill total is held by the meter counter check',
                        message: holdMessage(hold, channel),
                        metric: 'fm_em_bill_counter_holds_total',
                        value: channel.counterWh ?? 0,
                        action: 'Compare the meter counter with its minute records for this channel and period, fix the cause, then quote the bill again.'
                    });
                } finally {
                    this.pending.delete(key);
                }
                this.reported.record(key);
                this.observabilityRecorder.incrementCounter(
                    'em_bill_counter_holds'
                );
            });
        }
    }
}

export function holdCheck(
    hold: Pick<BillCounterHold, 'from' | 'to'>,
    channel: Pick<BillCounterHoldChannel, 'device' | 'channel' | 'direction'>
): string {
    return `em-bill-counter-hold:${channel.device}:${channel.channel}:${channel.direction}:${hold.from.toISOString()}/${hold.to.toISOString()}`;
}

function holdMessage(
    hold: BillCounterHold,
    channel: BillCounterHoldChannel
): string {
    const reason =
        channel.status === 'minutes_above_counter'
            ? 'its minute records exceed the meter counter'
            : 'the meter counter rose more than its minute records support';
    return `Meter ${channel.device} channel ${channel.channel} (${channel.direction}), ${hold.from.toISOString()} to ${hold.to.toISOString()}: ${reason} (counter ${channel.counterWh ?? 'unknown'} Wh, minutes ${channel.minuteWh} Wh).`;
}

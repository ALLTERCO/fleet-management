// Shapes the bill-hold alert port passes: held total per channel, direction and period

/** One channel whose bill total the counter check held. */
export interface BillCounterHoldChannel {
    device: string;
    channel: number;
    direction: 'import' | 'export';
    status: 'minutes_above_counter' | 'counter_above_minutes';
    counterWh: number | null;
    minuteWh: number;
}

/** The held channels of one organization's bill period. */
export interface BillCounterHold {
    organizationId: string;
    from: Date;
    to: Date;
    channels: readonly BillCounterHoldChannel[];
}

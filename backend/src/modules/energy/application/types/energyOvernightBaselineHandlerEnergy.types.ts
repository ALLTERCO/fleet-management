export interface MeterVerdict {
    ready: boolean;
    meanWatts: number | null;
    weeksObserved: number;
}

export interface NightWindow {
    startMinutes: number;
    endMinutes: number;
    spanMinutes: number;
    hoursOfDay: ReadonlySet<number>;
}

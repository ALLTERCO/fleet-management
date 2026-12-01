export type Weekday =
    | 'sunday'
    | 'monday'
    | 'tuesday'
    | 'wednesday'
    | 'thursday'
    | 'friday'
    | 'saturday';

export interface DayWindow {
    open?: string;
    close?: string;
    closed?: boolean;
}

export type OperatingHours = Partial<Record<Weekday, DayWindow>> & {
    timezone: string;
};

export interface LocalParts {
    weekday: Weekday;
    minutes: number;
}

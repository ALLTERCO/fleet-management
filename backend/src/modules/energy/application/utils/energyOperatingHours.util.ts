import type {
    DayWindow,
    LocalParts,
    OperatingHours,
    Weekday
} from '../types/energyOperatingHours.types';

// Open/closed math in the location's IANA timezone, converting each real instant for DST

export const WEEKDAYS = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday'
] as const;

function minutesOf(hhmm: string): number {
    const [h, m] = hhmm.split(':');
    return Number(h) * 60 + Number(m);
}

// Wall-clock weekday + minute-of-day at an instant, via a prebuilt formatter.
function localPartsAt(
    instant: Date,
    formatter: Intl.DateTimeFormat
): LocalParts {
    const parts = formatter.formatToParts(instant);
    const lookup = (type: string) =>
        parts.find((p) => p.type === type)?.value ?? '';
    const weekday = lookup('weekday').toLowerCase() as Weekday;
    // 24-hour formatting can emit '24' for midnight in some engines.
    const hour = Number(lookup('hour')) % 24;
    return {weekday, minutes: hour * 60 + Number(lookup('minute'))};
}

function windowOpen(window: DayWindow | undefined, minutes: number): boolean {
    if (!window || window.closed || !window.open || !window.close) return false;
    return (
        minutes >= minutesOf(window.open) && minutes < minutesOf(window.close)
    );
}

export function openWith(
    hours: OperatingHours,
    instant: Date,
    formatter: Intl.DateTimeFormat
): boolean {
    const {weekday, minutes} = localPartsAt(instant, formatter);
    return windowOpen(hours[weekday], minutes);
}

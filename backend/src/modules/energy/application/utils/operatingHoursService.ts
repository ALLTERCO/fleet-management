import {Injectable} from '@nestjs/common';

import {openWith} from './energyOperatingHours.util';

import type {OperatingHours} from '../types/energyOperatingHours.types';

interface PeriodSplit {
    openSec: number;
    closedSec: number;
    openFraction: number;
}

const STEP_MS = 60_000;
@Injectable()
export class OperatingHoursService {
    private readonly FORMATTERS = new Map<string, Intl.DateTimeFormat>();

    // Zone-bound formatter, or null for a bad zone so one location reads closed, not thrown
    private zoneFormatter(timezone: string): Intl.DateTimeFormat | null {
        const cached = this.FORMATTERS.get(timezone);
        if (cached) return cached;
        try {
            const formatter = new Intl.DateTimeFormat('en-US', {
                timeZone: timezone,
                weekday: 'long',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
            this.FORMATTERS.set(timezone, formatter);
            return formatter;
        } catch {
            return null;
        }
    }

    // True when within a declared open window; no window, closed day or bad timezone is closed
    public isOpenAt(hours: OperatingHours, instant: Date): boolean {
        const formatter = this.zoneFormatter(hours.timezone);
        return formatter ? openWith(hours, instant, formatter) : false;
    }

    // Splits [from, to) into open/closed seconds minute by minute, so DST days come out right
    public classifyPeriod(
        hours: OperatingHours,
        from: Date,
        to: Date
    ): PeriodSplit {
        // One formatter for the walk; null (bad zone) counts every minute as closed
        const formatter = this.zoneFormatter(hours.timezone);
        let openSec = 0;
        let closedSec = 0;
        let cursor = from.getTime();
        const end = to.getTime();
        while (cursor < end) {
            const stepEnd = Math.min(cursor + STEP_MS, end);
            const seconds = (stepEnd - cursor) / 1000;
            const open = formatter
                ? openWith(hours, new Date(cursor), formatter)
                : false;
            if (open) openSec += seconds;
            else closedSec += seconds;
            cursor = stepEnd;
        }
        const total = openSec + closedSec;
        return {
            openSec,
            closedSec,
            openFraction: total > 0 ? openSec / total : 0
        };
    }
}

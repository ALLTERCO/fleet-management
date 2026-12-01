// reports' functions for other modules (TARGET 6.1): every method forwards to
// today's internal function with its default deps; nothing is kept here.
import {Injectable} from '@nestjs/common';

import {reportTimezoneFor} from '../../application/services/report/energyEngineHelpers';
import {boundIncompleteRanges} from '../../application/services/report/energyReportCompleteness';

import type {EnergyIncompleteRange} from '../../../../types/api/energy';
import type {BoundedIncompleteRanges} from '../types/reports.coverage.types';

/** What other modules take from reports. */
@Injectable()
export class ReportsFacade {
    /** The ranges capped to the response limit; the count says when more exist. */
    public boundIncompleteRanges(
        ranges: readonly EnergyIncompleteRange[],
        count?: number
    ): BoundedIncompleteRanges {
        return boundIncompleteRanges(ranges, count);
    }

    /** The IANA zone for a report: the caller's override, else the organization default. */
    public reportTimezoneFor(
        orgId: string,
        paramTimezone: string | undefined
    ): Promise<string> {
        return reportTimezoneFor(orgId, paramTimezone);
    }
}

/** Temporary bridge for callers that are not Nest-injected yet (door run). */
export const reports = new ReportsFacade();

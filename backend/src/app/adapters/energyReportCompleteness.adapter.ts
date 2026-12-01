import {EnergyReportCompleteness} from '../../modules/energy/public/ports/energy.reportCompleteness.port';
import * as energyReportCompleteness from '../../modules/reports/application/services/report/energyReportCompleteness';

import type {
    EmIncompleteRange,
    EmIncompleteRangePage
} from '../../modules/energy/application/types/energyRepository.types';
import type {
    BoundedIncompleteRanges,
    OpenRangeRead,
    OpenRangeReader
} from '../../modules/energy/public/types/energy.reportCompleteness.types';
import type {ReportsFacade} from '../../modules/reports/public/facade/reports.facade';
import type {EnergyIncompleteRange} from '../../types/api/energy';

/** energy's report-completeness port: the cap through reports' facade, the rest over reports' completeness helpers. */
export class EnergyReportCompletenessAdapter
    implements EnergyReportCompleteness
{
    public constructor(private readonly reports: () => ReportsFacade) {}

    public boundIncompleteRanges(
        ranges: readonly EnergyIncompleteRange[],
        count?: number
    ): BoundedIncompleteRanges {
        return this.reports().boundIncompleteRanges(ranges, count);
    }

    public noIncompleteRanges(): BoundedIncompleteRanges {
        return energyReportCompleteness.noIncompleteRanges();
    }

    public publicIncompleteRanges(
        ranges: readonly EmIncompleteRange[],
        idMap: Readonly<Record<number, string>>,
        includePoint?: (device: string, channel: number) => boolean
    ): EnergyIncompleteRange[] {
        return energyReportCompleteness.publicIncompleteRanges(
            ranges,
            idMap,
            includePoint
        );
    }

    public readOpenRangePage(
        repo: OpenRangeReader,
        read: OpenRangeRead
    ): Promise<EmIncompleteRangePage> {
        return energyReportCompleteness.readOpenRangePage(repo, read);
    }

    public readOpenRangesToFilter(
        repo: OpenRangeReader,
        read: OpenRangeRead
    ): Promise<EmIncompleteRange[]> {
        return energyReportCompleteness.readOpenRangesToFilter(repo, read);
    }

    public rangeMatchesTags(
        range: Pick<EmIncompleteRange, 'kind' | 'tag'>,
        tags: readonly string[]
    ): boolean {
        return energyReportCompleteness.rangeMatchesTags(range, tags);
    }

    public readsEmTag(tags: readonly string[]): boolean {
        return energyReportCompleteness.readsEmTag(tags);
    }

    public tagRuleKeepsAll(tags: readonly string[]): boolean {
        return energyReportCompleteness.tagRuleKeepsAll(tags);
    }
}

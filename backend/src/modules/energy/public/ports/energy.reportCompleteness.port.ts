// Port for incomplete-range reads, filters and caps from reports; not a Nest token
import type {EnergyIncompleteRange} from '@contracts/energy';
import type {
    EmIncompleteRange,
    EmIncompleteRangePage
} from '../../application/types/energyRepository.types';
import type {
    BoundedIncompleteRanges,
    OpenRangeRead,
    OpenRangeReader
} from '../types/energy.reportCompleteness.types';

/** The report completeness helpers energy forwards to reports. */
export abstract class EnergyReportCompleteness {
    /** The ranges capped to the response limit; the count defaults to the list length. */
    public abstract boundIncompleteRanges(
        ranges: readonly EnergyIncompleteRange[],
        count?: number
    ): BoundedIncompleteRanges;

    /** No ranges and a zero count. */
    public abstract noIncompleteRanges(): BoundedIncompleteRanges;

    /** Public ranges for the devices and channels a caller covers. */
    public abstract publicIncompleteRanges(
        ranges: readonly EmIncompleteRange[],
        idMap: Readonly<Record<number, string>>,
        includePoint?: (device: string, channel: number) => boolean
    ): EnergyIncompleteRange[];

    /** One capped read: the list and the exact count. */
    public abstract readOpenRangePage(
        repo: OpenRangeReader,
        read: OpenRangeRead
    ): Promise<EmIncompleteRangePage>;

    /** The whole set of ranges, read once for the caller's own filters. */
    public abstract readOpenRangesToFilter(
        repo: OpenRangeReader,
        read: OpenRangeRead
    ): Promise<EmIncompleteRange[]>;

    /** True when the range concerns one of the read tags. */
    public abstract rangeMatchesTags(
        range: Pick<EmIncompleteRange, 'kind' | 'tag'>,
        tags: readonly string[]
    ): boolean;

    /** True when a tag is stored with the EM meter's records. */
    public abstract readsEmTag(tags: readonly string[]): boolean;

    /** True when the tag rule cannot drop a range, so the database count is exact. */
    public abstract tagRuleKeepsAll(tags: readonly string[]): boolean;
}
